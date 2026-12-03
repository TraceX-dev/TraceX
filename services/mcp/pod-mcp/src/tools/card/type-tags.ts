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

import card, { type Tag } from '@hcengineering/card'
import core, { ClassifierKind, type Data, type DocumentQuery, type TxOperations } from '@hcengineering/core'
import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { CardTypeError, findActiveModelClass, requireCardTypeEditor } from './type-access'

const CREATE_TAG_TOOL = 'card_type_create_tag'

interface CreateTagInput {
  workspace: string
  parentId: string
  name: string
  description?: string
}

async function createTag (client: TxOperations, args: CreateTagInput): Promise<Record<string, unknown>> {
  const parent = await findActiveModelClass(client, args.parentId)
  if (parent === undefined || (parent._class !== card.class.MasterTag && parent._class !== card.class.Tag)) {
    throw new CardTypeError('invalid_tag_parent', 'Use an active card type or tag ID from card_master_tag_details.')
  }

  const name = args.name.trim()
  if (name === '') throw new CardTypeError('tag_name_required', 'Provide a tag name.')
  const label = getEmbeddedLabel(name)
  const data: Data<Tag> = {
    extends: parent._id,
    label,
    description: args.description?.trim() || undefined,
    kind: ClassifierKind.MIXIN,
    icon: card.icon.Tag
  }
  const sameTag: DocumentQuery<Tag> = {
    space: core.space.Model,
    extends: parent._id,
    label: { $in: [label, name as IntlString] },
    removed: { $ne: true }
  }
  const current = await client.findOne(card.class.Tag, sameTag)
  if (current !== undefined) return { id: current._id, name, parentId: parent._id, created: false }

  // Use the normal model transaction so the platform assigns the tag's rank.
  const batch = client.apply(parent._id)
  batch.match(parent._class, { _id: parent._id, space: core.space.Model, removed: { $ne: true } })
  batch.notMatch(card.class.Tag, sameTag)
  const id = await batch.createDoc(card.class.Tag, core.space.Model, data)
  if ((await batch.commit()).result) return { id, name, parentId: parent._id, created: true }

  const concurrent = await client.findOne(card.class.Tag, sameTag)
  if (concurrent !== undefined) {
    return { id: concurrent._id, name, parentId: parent._id, created: concurrent._id === id }
  }
  throw new CardTypeError('card_type_tag_changed', 'Reload the parent and check that it is active before retrying.')
}

/** Registers creation of card tag mixins in the workspace model. */
export function registerCardTypeTagTool (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  server.registerTool(
    CREATE_TAG_TOOL,
    {
      title: 'Create card type tag',
      description:
        'Create a tag under an existing card type or tag as a workspace maintainer or owner. ' +
        'Use the parent ID from card_master_tag_details. The tag name is its display label. ' +
        'An existing active tag with that name under the same parent is returned on repeat requests.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<CreateTagInput>({
        type: 'object',
        properties: {
          workspace: { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` },
          parentId: { type: 'string', minLength: 1, description: 'The parent card type or tag ID.' },
          name: { type: 'string', pattern: '\\S', description: 'The displayed tag name.' },
          description: { type: 'string', description: 'Optional explanation of the tag.' }
        },
        required: ['workspace', 'parentId', 'name'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          id: { type: 'string' },
          name: { type: 'string' },
          parentId: { type: 'string' },
          created: { type: 'boolean' }
        },
        required: ['workspace', 'id', 'name', 'parentId', 'created']
      })
    },
    async (args) => {
      const { workspace } = args
      try {
        const { client, role } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
        requireCardTypeEditor(role)
        return jsonStructuredText({ workspace, ...(await createTag(client, args)) })
      } catch (err) {
        const error =
          err instanceof CardTypeError
            ? { code: err.code, message: err.message }
            : {
                code: 'card_type_tag_failed',
                message: 'Reload the card type details and check for the tag before retrying.'
              }
        return jsonText({ workspace, error }, true)
      }
    }
  )
}
