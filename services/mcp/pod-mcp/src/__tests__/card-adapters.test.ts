// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.

import type { PlatformContext } from '@hcengineering/ai-core'
import { type Card, type MasterTag, type Tag } from '@hcengineering/card'
import core, {
  TxOperations,
  type AnyAttribute,
  type Client,
  type Hierarchy,
  type Ref,
  type TxApplyIf
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import view from '@hcengineering/view'
import { fromJsonSchema } from '@modelcontextprotocol/server'
import { adaptCardTool } from '../tools/card/card-adapters'

type SharedTool = Parameters<typeof adaptCardTool>[0]

const TYPE = 'card-type' as Ref<MasterTag>
const TAG = 'review-tag' as Ref<Tag>
const CARD = 'card-id' as Ref<Card>
const writableCard: Partial<Card> = { _id: CARD, _class: TYPE, space: core.space.Workspace, modifiedOn: 5 }
const modelTag: Partial<Tag> = {
  _id: TAG,
  extends: TYPE,
  label: getEmbeddedLabel('Review: legal'),
  icon: view.ids.IconWithEmoji
}
const tagSchema = {
  type: 'array',
  items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
}

function fixture (active = false): { context: PlatformContext, findAll: jest.Mock, tx: jest.Mock } {
  const findAll = jest.fn().mockResolvedValue([modelTag])
  const findOne = jest.fn().mockResolvedValue(writableCard)
  const tx = jest.fn().mockResolvedValue({ success: true, serverTime: 0 })
  const hierarchy: Partial<Hierarchy> = {
    hasClass: () => true,
    getAncestors: () => [TYPE],
    getBaseClass: () => TYPE,
    hasMixin: () => active,
    findClass: () => undefined,
    findAttribute: (_owner, key) => {
      const attribute: Partial<AnyAttribute> = {
        showInForm: key === 'legal',
        showInCreate: false,
        required: key === 'legal',
        automationOnly: key === 'legal',
        visibleIf: key === 'legal' ? { approved: true } : undefined,
        rank: key === 'legal' ? '0|b:' : '0|a:'
      }
      return attribute as AnyAttribute
    }
  }
  const transport: Partial<Client> = { tx, findAll, findOne, getHierarchy: () => hierarchy as Hierarchy }
  const ctx: Partial<PlatformContext> = {
    client: new TxOperations(transport as Client, core.account.System),
    hierarchy: hierarchy as Hierarchy
  }
  return { context: ctx as PlatformContext, findAll, tx }
}

function sharedAssignmentTool (name: string, execute: SharedTool['execute']): SharedTool {
  return {
    name,
    description: 'Shared card tool.',
    inputSchema: { type: 'object', properties: { tags: structuredClone(tagSchema) } },
    execute
  }
}

describe('MCP card adapters', () => {
  it('accepts names on MCP and forwards only resolved IDs to the shared card creation tool', async () => {
    const { context } = fixture()
    const execute = jest.fn().mockResolvedValue({ ok: true, output: { id: CARD } })
    const shared = sharedAssignmentTool('card_create', execute)
    const exposed = adaptCardTool(shared)
    const input = { masterTagId: TYPE, tags: [{ name: ' review: LEGAL ' }] }
    expect(await fromJsonSchema(exposed.inputSchema)['~standard'].validate(input)).toEqual({ value: input })
    expect(await fromJsonSchema(shared.inputSchema)['~standard'].validate(input)).toHaveProperty('issues')
    await expect(exposed.execute(input, context)).resolves.toEqual({ ok: true, output: { id: CARD } })
    expect(execute).toHaveBeenCalledWith({ masterTagId: TYPE, tags: [{ id: TAG, attributes: undefined }] }, context)
    expect(shared.inputSchema.properties.tags).toEqual(tagSchema)
  })

  it('applies bare tags with a guarded mixin transaction and leaves the original update schema intact', async () => {
    const { context, tx } = fixture()
    const execute = jest.fn().mockResolvedValue({ ok: true, output: { id: CARD, updated: true } })
    const shared = sharedAssignmentTool('card_update', execute)
    const exposed = adaptCardTool(shared)
    const input = { cardId: CARD, tags: [{ name: 'Review: legal' }] }
    await expect(exposed.execute(input, context)).resolves.toMatchObject({ ok: true })
    expect(execute).toHaveBeenCalledWith({ cardId: CARD, tags: [] }, expect.anything())
    const transaction: TxApplyIf = tx.mock.calls[0][0]
    expect(transaction.match).toEqual([
      {
        _class: TYPE,
        query: {
          _id: CARD,
          space: core.space.Workspace,
          modifiedOn: 5,
          readonly: { $ne: true },
          isLatest: { $ne: false }
        }
      }
    ])
    expect(transaction.txes).toEqual([
      expect.objectContaining({ _class: core.class.TxMixin, objectId: CARD, mixin: TAG, attributes: {} })
    ])
    expect(shared.inputSchema.properties.tags).toEqual(tagSchema)
  })

  it('returns ambiguous names before invoking the shared tool or writing changes', async () => {
    const { context, findAll, tx } = fixture()
    findAll.mockResolvedValue([modelTag, { ...modelTag, _id: 'review-tag-other' }])
    const execute = jest.fn()
    const exposed = adaptCardTool(sharedAssignmentTool('card_update', execute))
    await expect(exposed.execute({ cardId: CARD, tags: [{ name: 'Review: legal' }] }, context)).resolves.toMatchObject({
      ok: false,
      error: { code: 'ambiguous_tag_name', details: { candidates: [{ id: TAG }, { id: 'review-tag-other' }] } }
    })
    expect(execute).not.toHaveBeenCalled()
    expect(tx).not.toHaveBeenCalled()
  })

  it('reports ordered field settings, icons, tag parents and relation IDs in MCP card type details', async () => {
    const { context, findAll } = fixture()
    const relation = { _id: 'association', classA: TYPE, classB: TAG, nameA: 'Types', nameB: 'Tags', type: 'N:N' }
    findAll.mockImplementation(async (clazz) => (clazz === core.class.Association ? [relation] : [modelTag]))
    const output = {
      id: TYPE,
      attributes: [
        { key: 'legal', ownerId: TYPE, required: false },
        { key: 'reviewer', ownerId: TYPE }
      ],
      tags: [{ id: TAG, label: 'Review: legal', removed: false, attributes: [{ key: 'reviewer', ownerId: TAG }] }]
    }
    const fieldSchema = {
      type: 'array',
      items: { type: 'object', properties: { key: { type: 'string' }, ownerId: { type: 'string' } } }
    }
    const shared: SharedTool = {
      name: 'card_master_tag_details',
      description: 'Shared card details.',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          attributes: fieldSchema,
          tags: { type: 'array', items: { type: 'object', properties: { attributes: fieldSchema } } }
        }
      },
      execute: async () => ({ ok: true, output })
    }
    const exposed = adaptCardTool(shared)
    await expect(exposed.execute({ masterTagId: TYPE }, context)).resolves.toMatchObject({
      ok: true,
      output: {
        attributes: [
          { key: 'reviewer', showInForm: false, mandatory: false, automationOnly: false, visibleIf: null },
          {
            key: 'legal',
            showInForm: true,
            showInCreate: false,
            mandatory: true,
            required: false,
            automationOnly: true,
            visibleIf: { approved: true }
          }
        ],
        tags: [
          {
            id: TAG,
            name: 'Review: legal',
            parentId: TYPE,
            icon: view.ids.IconWithEmoji,
            attributes: [{ showInForm: false }]
          }
        ],
        relations: [{ id: 'association', classA: TYPE, classB: TAG }]
      }
    })
    expect(shared.outputSchema.properties).not.toHaveProperty('relations')
    expect(output.tags[0]).not.toHaveProperty('name')
    expect(output.attributes[0]).not.toHaveProperty('showInForm')
  })
})
