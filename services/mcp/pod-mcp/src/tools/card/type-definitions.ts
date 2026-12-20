//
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
//

import card, { type MasterTag } from '@hcengineering/card'
import core, { ClassifierKind, type Data, type Doc, type DocumentQuery, type MeasureContext } from '@hcengineering/core'
import { getEmbeddedLabel, type Asset, type IntlString } from '@hcengineering/platform'
import view from '@hcengineering/view'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceConnection, WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { CardTypeError, findActiveCardType, requireCardTypeEditor } from './type-access'
import { cardIconSchema, resolveCardIcon, type CardIconInput } from './type-icons'

interface CreateCardTypeInput {
  workspace: string
  name: string
  description?: string
  parentTypeId?: string
}

interface SetCardTypeIconInput {
  workspace: string
  typeId: string
  icon: CardIconInput
}

// IconWithEmoji also stores code points and image blob IDs in the model's color field.
interface IconDocument extends Doc {
  icon?: Asset
  color?: number | number[] | string
}

async function createCardType (
  { client }: WorkspaceConnection,
  args: CreateCardTypeInput
): Promise<Record<string, unknown>> {
  const name = args.name.trim()
  if (name === '') throw new CardTypeError('card_type_name_required', 'Provide a card type name.')
  const parent = args.parentTypeId === undefined ? undefined : await findActiveCardType(client, args.parentTypeId)
  if (parent !== undefined && parent._class !== card.class.MasterTag) {
    throw new CardTypeError('invalid_card_type_parent', 'Use a card type ID as the parent.')
  }
  const parentId = parent?._id ?? card.class.Card
  const label = getEmbeddedLabel(name)
  const sameType: DocumentQuery<MasterTag> = {
    space: core.space.Model,
    extends: parentId,
    label: { $in: [label, name as IntlString] },
    removed: { $ne: true }
  }
  const existing = await client.findOne(card.class.MasterTag, sameType)
  if (existing !== undefined) return { id: existing._id, name, parentId, created: false }

  const data: Data<MasterTag> = {
    extends: parentId,
    kind: ClassifierKind.CLASS,
    label,
    description: args.description?.trim() || undefined,
    icon: parent?.icon ?? card.icon.MasterTag,
    color: parent?.color
  }
  const batch = client.apply(parentId).notMatch(card.class.MasterTag, sameType)
  if (parent !== undefined) {
    batch.match(card.class.MasterTag, { _id: parent._id, space: core.space.Model, removed: { $ne: true } })
  }
  const id = await batch.createDoc(card.class.MasterTag, core.space.Model, data)
  if ((await batch.commit()).result) return { id, name, parentId, created: true }

  const concurrent = await client.findOne(card.class.MasterTag, sameType)
  if (concurrent !== undefined) return { id: concurrent._id, name, parentId, created: concurrent._id === id }
  throw new CardTypeError('card_type_create_changed', 'Reload the card types and check the parent before retrying.')
}

async function setCardTypeIcon (
  connection: WorkspaceConnection,
  ctx: MeasureContext,
  args: SetCardTypeIconInput
): Promise<Record<string, unknown>> {
  const { client } = connection
  const owner = await findActiveCardType(client, args.typeId)
  const current: IconDocument = owner
  const icon = view.ids.IconWithEmoji
  const color = await resolveCardIcon(connection, ctx, args.icon)
  if (current.icon !== icon || JSON.stringify(current.color) !== JSON.stringify(color)) {
    const batch = client.apply(owner._id).match(owner._class, {
      _id: owner._id,
      space: core.space.Model,
      removed: { $ne: true },
      modifiedOn: owner.modifiedOn
    })
    await batch.update<IconDocument>(current, { icon, color })
    if (!(await batch.commit()).result) {
      throw new CardTypeError('card_type_icon_changed', 'The type changed. Reload its details before retrying.')
    }
  }
  return { typeId: owner._id, icon, iconColor: color }
}

/** Registers creation of card types and editing of card type and tag icons. */
export function registerCardTypeDefinitionTools (
  server: McpServer,
  auth: TraceXAuthInfo,
  manager: WorkspaceManager,
  ctx: MeasureContext
): void {
  async function execute (
    workspace: string,
    operation: (connection: WorkspaceConnection) => Promise<Record<string, unknown>>
  ): Promise<CallToolResult> {
    try {
      const connection = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
      requireCardTypeEditor(connection.role)
      return jsonStructuredText({ workspace, ...(await operation(connection)) })
    } catch (error) {
      const detail =
        error instanceof CardTypeError
          ? { code: error.code, message: error.message }
          : { code: 'card_type_edit_failed', message: 'Reload the workspace card types before retrying.' }
      return jsonText({ workspace, error: detail }, true)
    }
  }

  const workspaceProperty = {
    type: 'string',
    minLength: 1,
    description: `Exact workspace ID from ${meWorkspacesToolId}.`
  }
  server.registerTool(
    'card_type_create',
    {
      title: 'Create card type',
      description:
        'Create a live card type as a workspace maintainer or owner. Omit parentTypeId for a top-level type. ' +
        'An active type with the same name under the same parent is returned on repeat requests.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<CreateCardTypeInput>({
        type: 'object',
        properties: {
          workspace: workspaceProperty,
          name: { type: 'string', pattern: '\\S' },
          description: { type: 'string' },
          parentTypeId: { type: 'string', minLength: 1, description: 'Optional parent card type ID.' }
        },
        required: ['workspace', 'name'],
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
    async (args) => await execute(args.workspace, async (connection) => await createCardType(connection, args))
  )

  server.registerTool(
    'card_type_set_icon',
    {
      title: 'Set card type or tag icon',
      description:
        'Set the icon of an installed card type or tag. Pass a Unicode emoji, an existing image blob ID, or base64 ' +
        'image bytes with their MIME type. Images must be PNG, JPEG or WebP. Uploads can be up to 512 KiB. ' +
        'Reuse the returned iconColor as blobId when applying the same image to another type.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<SetCardTypeIconInput>({
        type: 'object',
        properties: {
          workspace: workspaceProperty,
          typeId: { type: 'string', minLength: 1, description: 'Card type or tag ID from card_master_tag_details.' },
          icon: cardIconSchema
        },
        required: ['workspace', 'typeId', 'icon'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          typeId: { type: 'string' },
          icon: { type: 'string' },
          iconColor: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'integer' } }] }
        },
        required: ['workspace', 'typeId', 'icon', 'iconColor']
      })
    },
    async (args) => await execute(args.workspace, async (connection) => await setCardTypeIcon(connection, ctx, args))
  )
}
