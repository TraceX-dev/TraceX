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

import card from '@hcengineering/card'
import contact from '@hcengineering/contact'
import core, {
  ClassifierKind,
  type Association,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { CardTypeError, findActiveModelClass, requireCardTypeEditor } from './type-access'

const CREATE_RELATION_TOOL = 'card_type_create_relation'

interface CreateRelationInput {
  workspace: string
  classA: string
  classB: string
  nameA: string
  nameB: string
  type?: Association['type']
  description?: string
  automationOnly?: boolean
}

interface CreateRelationResult {
  id: Ref<Association>
  classA: Ref<Class<Doc>>
  classB: Ref<Class<Doc>>
  type: Association['type']
  nameA: string
  nameB: string
  created: boolean
}

async function createRelation (client: TxOperations, args: CreateRelationInput): Promise<CreateRelationResult> {
  const [a, b] = await Promise.all([
    findActiveModelClass(client, args.classA),
    findActiveModelClass(client, args.classB)
  ])
  const hierarchy = client.getHierarchy()
  const isCardType = (id: Ref<Class<Doc>>): boolean =>
    id !== card.class.Card && hierarchy.isDerived(id, card.class.Card)
  const cardA = a !== undefined && isCardType(a._id)
  const cardB = b !== undefined && isCardType(b._id)
  if (
    a === undefined ||
    b === undefined ||
    (!cardA && !cardB) ||
    (!cardA && !hierarchy.isDerived(a._id, contact.class.Contact)) ||
    (!cardB && !hierarchy.isDerived(b._id, contact.class.Contact))
  ) {
    throw new CardTypeError(
      'invalid_relation_endpoints',
      'Choose active card type or tag IDs from card_master_tag_details. A relation may have a contact class on one side.'
    )
  }

  const nameA = args.nameA.trim()
  const nameB = args.nameB.trim()
  if (nameA === '' || nameB === '') {
    throw new CardTypeError('relation_names_required', 'Provide a name for each side of the relation.')
  }
  const endpoints = { classA: a._id, classB: b._id, nameA, nameB, type: args.type ?? 'N:N' }
  const description = args.description?.trim()
  const data: Data<Association> = {
    ...endpoints,
    label: core.string.Relation,
    extends: core.class.Relation,
    kind: ClassifierKind.CLASS,
    description: description ? getEmbeddedLabel(description) : undefined,
    automationOnly: args.automationOnly ?? false
  }
  const identical: DocumentQuery<Association> = {
    ...endpoints,
    space: core.space.Model,
    description: data.description ?? { $exists: false },
    automationOnly: data.automationOnly === true ? true : { $ne: true },
    filterA: { $exists: false },
    filterB: { $exists: false }
  }
  const current = await client.findOne(core.class.Association, identical)
  if (current !== undefined) return { id: current._id, ...endpoints, created: false }

  const batch = client.apply(JSON.stringify([CREATE_RELATION_TOOL, a._id, b._id]))
  for (const endpoint of a._id === b._id ? [a] : [a, b]) {
    batch.match(endpoint._class, { _id: endpoint._id, space: core.space.Model, removed: { $ne: true } })
  }
  batch.notMatch(core.class.Association, identical)
  const id = await batch.createDoc(core.class.Association, core.space.Model, data)
  if ((await batch.commit()).result) return { id, ...endpoints, created: true }

  const concurrent = await client.findOne(core.class.Association, identical)
  if (concurrent !== undefined) return { id: concurrent._id, ...endpoints, created: concurrent._id === id }
  throw new CardTypeError('card_type_relation_changed', 'Reload the relation endpoints and check that both are active.')
}

/** Registers creation of native Relations settings in the workspace model. */
export function registerCardTypeRelationTool (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  const properties = {
    classA: { type: 'string', minLength: 1, description: 'Model class ID for side A. Use the one side for 1:N.' },
    classB: { type: 'string', minLength: 1, description: 'Model class ID for side B. Use the many side for 1:N.' },
    nameA: { type: 'string', pattern: '\\S', description: 'Name of side A, displayed on side B.' },
    nameB: { type: 'string', pattern: '\\S', description: 'Name of side B, displayed on side A.' },
    type: { type: 'string', enum: ['1:1', '1:N', 'N:N'], default: 'N:N' },
    workspace: { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` }
  }
  server.registerTool(
    CREATE_RELATION_TOOL,
    {
      title: 'Create card type relation',
      description:
        'Create a relation definition in card type settings as a workspace maintainer or owner. ' +
        'Use exact class and tag IDs from card_master_tag_details. At least one side is a card type or tag. ' +
        'The other side may be a contact class. Returns the association ID for relation slots in processes. ' +
        'An identical request returns the existing association.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<CreateRelationInput>({
        type: 'object',
        properties: { ...properties, description: { type: 'string' }, automationOnly: { type: 'boolean' } },
        required: ['workspace', 'classA', 'classB', 'nameA', 'nameB'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...properties, id: { type: 'string' }, created: { type: 'boolean' } },
        required: ['workspace', 'id', 'classA', 'classB', 'nameA', 'nameB', 'type', 'created']
      })
    },
    async (args) => {
      const { workspace } = args
      try {
        const { client, role } = await manager.getConnection(
          auth.extra.accountToken,
          workspace,
          auth.extra.workspaceId,
          true
        )
        requireCardTypeEditor(role)
        return jsonStructuredText({ workspace, ...(await createRelation(client, args)) })
      } catch (err) {
        const error =
          err instanceof CardTypeError
            ? { code: err.code, message: err.message }
            : {
                code: 'card_type_relation_failed',
                message: 'Reload the card type details and check for the relation before retrying.'
              }
        return jsonText({ workspace, error }, true)
      }
    }
  )
}
