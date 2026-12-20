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

import core, { type ApplyOperations, type Data, type Enum, type Ref, type TxOperations } from '@hcengineering/core'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { CardTypeError, requireCardTypeEditor } from './type-access'

export const LIST_ENUMS_TOOL = 'card_list_enums'

export interface EnumDefinition {
  name: string
  values: string[]
}

export const ENUM_DEFINITION_PROPERTIES = {
  name: { type: 'string', pattern: '\\S', description: 'Display name of the workspace enum.' },
  values: {
    type: 'array',
    items: { type: 'string', pattern: '\\S' },
    minItems: 1,
    uniqueItems: true,
    description: 'Distinct option labels in display order. Card values use these labels.'
  }
}

interface EnumResult extends EnumDefinition {
  enumId: Ref<Enum>
}

/** Stages a native model enum or reuses the unique enum with the same name and options. */
export async function stageEnum (
  client: TxOperations,
  batch: ApplyOperations,
  definition: EnumDefinition
): Promise<EnumResult & { created: boolean }> {
  const name = definition.name.trim()
  const values = definition.values.map((value) => value.trim())
  if (name === '' || values.length === 0 || values.includes('') || new Set(values).size !== values.length) {
    throw new CardTypeError('invalid_enum_definition', 'Provide an enum name and distinct, non-empty option labels.')
  }

  const query = { space: core.space.Model, name }
  const existing = await client.findAll(core.class.Enum, query, { limit: 2 })
  if (existing.length > 0) {
    const [current] = existing
    if (
      existing.length !== 1 ||
      current.enumValues.length !== values.length ||
      !current.enumValues.every((value, index) => value === values[index])
    ) {
      throw new CardTypeError(
        'enum_name_conflict',
        `An enum with this name already exists. Use its exact enumId from ${LIST_ENUMS_TOOL} or choose a different name.`
      )
    }
    batch.match(core.class.Enum, { ...query, _id: current._id, modifiedOn: current.modifiedOn })
    return { enumId: current._id, name, values, created: false }
  }

  batch.notMatch(core.class.Enum, query)
  const data: Data<Enum> = { name, enumValues: values }
  const enumId = await batch.createDoc(core.class.Enum, core.space.Model, data)
  return { enumId, name, values, created: true }
}

export function registerCardEnumTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  const workspaceProperty = {
    type: 'string',
    minLength: 1,
    description: `Exact workspace ID from ${meWorkspacesToolId}.`
  }
  const enumProperties = {
    enumId: { type: 'string' },
    name: { type: 'string' },
    values: { type: 'array', items: { type: 'string' } }
  }
  const enumResult = { type: 'object', properties: enumProperties, required: ['enumId', 'name', 'values'] }

  server.registerTool(
    LIST_ENUMS_TOOL,
    {
      title: 'List workspace enums',
      description: 'Find workspace enums and their allowed values. Pass enumId to card_type_add_field to reuse one.',
      annotations: { readOnlyHint: true },
      inputSchema: fromJsonSchema<{ workspace: string, name?: string }>({
        type: 'object',
        properties: {
          workspace: workspaceProperty,
          name: { type: 'string', pattern: '\\S', description: 'Optional exact enum name.' }
        },
        required: ['workspace'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { workspace: { type: 'string' }, enums: { type: 'array', items: enumResult } },
        required: ['workspace', 'enums']
      })
    },
    async ({ workspace, name }) => {
      try {
        const { client } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
        const enums = await client.findAll(core.class.Enum, {
          space: core.space.Model,
          ...(name === undefined ? {} : { name: name.trim() })
        })
        return jsonStructuredText({
          workspace,
          enums: enums.map((item) => ({ enumId: item._id, name: item.name, values: item.enumValues }))
        })
      } catch {
        return jsonText(
          { workspace, error: { code: 'enum_list_failed', message: 'Verify workspace access and retry.' } },
          true
        )
      }
    }
  )

  server.registerTool(
    'card_create_enum',
    {
      title: 'Create workspace enum',
      description:
        'Create a workspace enum as a maintainer or owner and return its enumId. Reuses a unique enum with the same name and ordered values. ' +
        'To create an enum and add its field in one operation, pass the name and values directly to card_type_add_field.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<EnumDefinition & { workspace: string }>({
        type: 'object',
        properties: { workspace: workspaceProperty, ...ENUM_DEFINITION_PROPERTIES },
        required: ['workspace', 'name', 'values'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { workspace: { type: 'string' }, ...enumProperties, created: { type: 'boolean' } },
        required: ['workspace', ...enumResult.required, 'created']
      })
    },
    async (args) => {
      const { workspace } = args
      try {
        const { client, role } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
        requireCardTypeEditor(role)
        const batch = client.apply(core.class.Enum)
        const result = await stageEnum(client, batch, args)
        if (result.created && !(await batch.commit()).result) {
          throw new CardTypeError('enum_changed', `Check ${LIST_ENUMS_TOOL} before retrying.`)
        }
        return jsonStructuredText({ workspace, ...result })
      } catch (err) {
        const error =
          err instanceof CardTypeError
            ? { code: err.code, message: err.message }
            : {
                code: 'enum_create_failed',
                message: `Verify workspace access and check ${LIST_ENUMS_TOOL} before retrying.`
              }
        return jsonText({ workspace, error }, true)
      }
    }
  )
}
