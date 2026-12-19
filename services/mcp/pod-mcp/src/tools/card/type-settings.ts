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

import card from '@hcengineering/card'
import chunter from '@hcengineering/chunter'
import core, { type Ref } from '@hcengineering/core'
import process, { type Process } from '@hcengineering/process'
import view, { type Viewlet } from '@hcengineering/view'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceConnection, WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { packageInspectInstalledToolId } from '../package/tool-ids'
import { CardTypeError, findActiveCardType, requireCardTypeEditor } from './type-access'
import { buildViewFieldConfig, describeViewFields } from './type-view-fields'

const LIST_VIEWS_TOOL = 'card_type_list_views'

function describeView (viewlet: Viewlet): Record<string, unknown> {
  return {
    viewId: viewlet._id,
    typeId: viewlet.attachTo,
    title: viewlet.title,
    descriptorId: viewlet.descriptor,
    variant: viewlet.variant,
    modifiedOn: viewlet.modifiedOn,
    fields: describeViewFields(viewlet)
  }
}

/** Registers live card type settings available to MCP clients. */
export function registerCardTypeSettingsTools (
  server: McpServer,
  auth: TraceXAuthInfo,
  manager: WorkspaceManager
): void {
  async function execute (
    workspace: string,
    write: boolean,
    operation: (connection: WorkspaceConnection) => Promise<Record<string, unknown>>,
    refreshModel = false
  ): Promise<CallToolResult> {
    try {
      const connection = await manager.getConnection(
        auth.extra.accountToken,
        workspace,
        auth.extra.workspaceId,
        refreshModel
      )
      if (write) requireCardTypeEditor(connection.role)
      return jsonStructuredText({ workspace, ...(await operation(connection)) })
    } catch (error) {
      const detail =
        error instanceof CardTypeError
          ? { code: error.code, message: error.message }
          : { code: 'card_type_settings_failed', message: 'Check workspace access and reload the card type settings.' }
      return jsonText({ workspace, error: detail }, true)
    }
  }

  const workspace = { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` }
  const id = { type: 'string', minLength: 1 }
  const name = { type: 'string', pattern: '\\S' }
  const typeId = { ...id, description: 'Card type or tag ID from card_master_tag_details.' }

  server.registerTool(
    'process_rename',
    {
      title: 'Rename a workspace process',
      description: `Change the display name of a local process, including one imported from Marketplace. For an installed package, use the available local processId from ${packageInspectInstalledToolId}. Requires a workspace maintainer or owner.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<{ workspace: string, processId: string, name: string }>({
        type: 'object',
        properties: { workspace, processId: id, name },
        required: ['workspace', 'processId', 'name'],
        additionalProperties: false
      })
    },
    async (args) =>
      await execute(args.workspace, true, async ({ client }) => {
        const current = await client.findOne(process.class.Process, {
          _id: args.processId as Ref<Process>,
          space: core.space.Model
        })
        if (current === undefined) {
          throw new CardTypeError('process_not_found', `Use a local processId from ${packageInspectInstalledToolId}.`)
        }
        const name = args.name.trim()
        if (name === '') throw new CardTypeError('process_name_required', 'Provide a process name.')
        if (name !== current.name) {
          const batch = client.apply(current._id).match(process.class.Process, {
            _id: current._id,
            space: current.space,
            modifiedOn: current.modifiedOn,
            name: current.name
          })
          await batch.update(current, { name })
          if (!(await batch.commit()).result) {
            throw new CardTypeError('process_changed', 'The process changed. Reload its definition before retrying.')
          }
        }
        return { processId: current._id, typeId: current.masterTag, name }
      })
  )

  server.registerTool(
    LIST_VIEWS_TOOL,
    {
      title: 'List card type views and fields',
      description:
        'List the views configured on a card type or tag with their IDs, descriptors, revision timestamps and ordered fields. Use the ID and modifiedOn for editing. When field keys repeat, use the indexes from this result.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<{ workspace: string, typeId: string }>({
        type: 'object',
        properties: { workspace, typeId },
        required: ['workspace', 'typeId'],
        additionalProperties: false
      })
    },
    async (args) =>
      await execute(args.workspace, false, async ({ client }) => {
        const owner = await findActiveCardType(client, args.typeId)
        const views = await client.findAll(view.class.Viewlet, { space: core.space.Model, attachTo: owner._id })
        return { typeId: owner._id, views: views.map(describeView) }
      })
  )

  server.registerTool(
    'card_type_set_view_fields',
    {
      title: 'Set fields on a card type view',
      description: `Set the complete ordered list of editable fields on a Table or other configured view. Read ${LIST_VIEWS_TOOL} and pass its viewId and modifiedOn as expectedModifiedOn. Use stored field keys from the view or card_master_tag_details. Use a zero-based view entry index when a key is ambiguous. Omit fields to hide them and use [] to hide all editable fields. Layout entries are preserved. Requires a workspace maintainer or owner.`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<{
        workspace: string
        viewId: string
        expectedModifiedOn: number
        fields: Array<string | number>
      }>({
        type: 'object',
        properties: {
          workspace,
          viewId: id,
          expectedModifiedOn: { type: 'integer', minimum: 0 },
          fields: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] } }
        },
        required: ['workspace', 'viewId', 'expectedModifiedOn', 'fields'],
        additionalProperties: false
      })
    },
    async (args) =>
      await execute(
        args.workspace,
        true,
        async ({ client }) => {
          const query = { _id: args.viewId as Ref<Viewlet>, space: core.space.Model }
          const current = await client.findOne(view.class.Viewlet, query)
          if (current === undefined) throw new CardTypeError('view_not_found', `Use a viewId from ${LIST_VIEWS_TOOL}.`)
          const owner = await findActiveCardType(client, current.attachTo)
          const changed = (): CardTypeError =>
            new CardTypeError('view_changed', `The view changed. Reload it with ${LIST_VIEWS_TOOL} before retrying.`)
          if (current.modifiedOn !== args.expectedModifiedOn) throw changed()
          const config = buildViewFieldConfig(client.getHierarchy(), current, args.fields)
          if (JSON.stringify(current.config) === JSON.stringify(config)) return describeView(current)
          const batch = client.apply(current._id).match(view.class.Viewlet, {
            ...query,
            attachTo: owner._id,
            modifiedOn: current.modifiedOn
          })
          await batch.update(current, { config })
          if (!(await batch.commit()).result) throw changed()
          const updated = await client.findOne(view.class.Viewlet, query)
          if (updated === undefined) throw changed()
          return describeView(updated)
        },
        true
      )
  )

  server.registerTool(
    'card_type_add_default_discussion',
    {
      title: 'Add a default discussion',
      description:
        'Configure a named default discussion for newly created cards of a card type and its subtypes. Visibility is participants by default and can be set to public. A repeat request with the same name and visibility returns the existing configuration. Requires a workspace maintainer or owner.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<{
        workspace: string
        typeId: string
        name: string
        visibility?: 'participants' | 'public'
      }>({
        type: 'object',
        properties: {
          workspace,
          typeId: { ...id, description: 'Card type ID from card_master_tag_details.' },
          name,
          visibility: { type: 'string', enum: ['participants', 'public'] }
        },
        required: ['workspace', 'typeId', 'name'],
        additionalProperties: false
      })
    },
    async (args) =>
      await execute(args.workspace, true, async ({ client }) => {
        const owner = await findActiveCardType(client, args.typeId)
        if (owner._class !== card.class.MasterTag) {
          throw new CardTypeError('invalid_discussion_type', 'Use the ID of a card type for a default discussion.')
        }
        const name = args.name.trim()
        if (name === '') throw new CardTypeError('discussion_name_required', 'Provide a default discussion name.')
        const visibility = args.visibility ?? 'participants'
        const definition = chunter.class.DefaultDiscussion
        const query = { space: core.space.Model, ofClass: owner._id, name }
        const existing = await client.findOne(definition, query)
        if (existing !== undefined) {
          if (existing.visibility !== visibility) {
            throw new CardTypeError(
              'default_discussion_exists',
              'A default discussion with this name uses a different visibility.'
            )
          }
          return { discussionId: existing._id, typeId: owner._id, name, visibility, created: false }
        }
        const batch = client
          .apply(owner._id)
          .notMatch(definition, query)
          .match(owner._class, {
            _id: owner._id,
            space: core.space.Model,
            removed: { $ne: true }
          })
        const discussionId = await batch.createDoc(definition, core.space.Model, {
          ofClass: owner._id,
          name,
          visibility
        })
        if ((await batch.commit()).result) return { discussionId, typeId: owner._id, name, visibility, created: true }
        const concurrent = await client.findOne(definition, query)
        if (concurrent?.visibility === visibility) {
          return { discussionId: concurrent._id, typeId: owner._id, name, visibility, created: false }
        }
        throw new CardTypeError(
          'default_discussion_changed',
          'Reload the card type and its discussions before retrying.'
        )
      })
  )
}
