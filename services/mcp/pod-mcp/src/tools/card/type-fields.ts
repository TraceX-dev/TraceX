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
import core, {
  AccountRole,
  DateRangeMode,
  generateId,
  IndexKind,
  roleOrder,
  type AnyAttribute,
  type ApplyOperations,
  type ArrOf,
  type Class,
  type Data,
  type Doc,
  type Enum,
  type EnumOf,
  type Ref,
  type RefTo,
  type TxOperations,
  type Type,
  type TypeDate
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { packageAuthoringGuideToolId } from '../package/tool-ids'

const DATE_TYPE: TypeDate = {
  _class: core.class.TypeDate,
  label: core.string.Date,
  icon: core.icon.TypeDate,
  mode: DateRangeMode.DATE,
  withShift: true
}

const SIMPLE_FIELD_TYPES = {
  string: { _class: core.class.TypeString, label: core.string.String, icon: core.icon.TypeString },
  number: { _class: core.class.TypeNumber, label: core.string.Number, icon: core.icon.TypeNumber },
  boolean: { _class: core.class.TypeBoolean, label: core.string.Boolean, icon: core.icon.TypeBoolean },
  date: DATE_TYPE,
  markup: { _class: core.class.TypeMarkup, label: core.string.Markup, icon: core.icon.TypeMarkup },
  hyperlink: { _class: core.class.TypeHyperlink, label: core.string.Hyperlink, icon: core.icon.TypeHyperlink },
  collaborative: {
    _class: core.class.TypeCollaborativeDoc,
    label: core.string.MarkupBlobRef,
    icon: core.icon.TypeMarkup
  }
} satisfies Record<string, Type<unknown>>

type FieldType =
  | { kind: keyof typeof SIMPLE_FIELD_TYPES }
  | { kind: 'reference', targetClassId: string, multiple?: boolean }
  | { kind: 'enum', enumId: string }

interface FieldInput {
  workspace: string
  typeId: string
  label: string
}

interface AddFieldInput extends FieldInput {
  type: FieldType
  description?: string
  required?: boolean
  showInForm?: boolean
  showInCreate?: boolean
}

interface RenameFieldInput extends FieldInput {
  key: string
}

interface FieldResult {
  id: Ref<AnyAttribute>
  key: string
  label: string
}

class CardTypeError extends Error {
  constructor (
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'CardTypeError'
  }
}

async function resolveFieldType (client: TxOperations, type: FieldType): Promise<Type<unknown>> {
  switch (type.kind) {
    case 'enum': {
      const target = await client.findOne(core.class.Enum, { _id: type.enumId as Ref<Enum> })
      if (target === undefined) throw new CardTypeError('invalid_enum_id', 'The enum was not found in this workspace.')
      const fieldType: EnumOf = {
        _class: core.class.EnumOf,
        label: core.string.Enum,
        icon: core.icon.TypeEnumOf,
        of: target._id
      }
      return fieldType
    }
    case 'reference': {
      const targetId = type.targetClassId as Ref<Class<Doc>>
      const hierarchy = client.getHierarchy()
      const target = await client.findOne(core.class.Class, { _id: targetId })
      if (
        target === undefined ||
        ('removed' in target && target.removed === true) ||
        !hierarchy.isDerived(targetId, core.class.Doc)
      ) {
        throw new CardTypeError('invalid_reference_class', 'The reference target must be an active document class.')
      }
      const reference: RefTo<Doc> = {
        _class: core.class.RefTo,
        label: core.string.Ref,
        icon: core.icon.TypeRef,
        to: targetId
      }
      if (type.multiple !== true) return reference
      const array: ArrOf<Ref<Class<Doc>>> = {
        _class: core.class.ArrOf,
        label: core.string.Array,
        icon: core.icon.TypeArray,
        of: reference
      }
      return array
    }
    default:
      return SIMPLE_FIELD_TYPES[type.kind]
  }
}

function editCardType (client: TxOperations, owner: Class<Doc>): ApplyOperations {
  return client.apply(owner._id).match(owner._class, { _id: owner._id, removed: { $ne: true } })
}

async function addField (client: TxOperations, owner: Class<Doc>, args: AddFieldInput): Promise<FieldResult> {
  const type = await resolveFieldType(client, args.type)
  const key = 'custom' + generateId()
  const label = args.label.trim()
  const description = args.description?.trim()
  const data: Data<AnyAttribute> = {
    attributeOf: owner._id,
    name: key,
    label: getEmbeddedLabel(label),
    description: description ? getEmbeddedLabel(description) : undefined,
    isCustom: true,
    type,
    index: type._class === core.class.TypeString || type._class === core.class.EnumOf ? IndexKind.FullText : undefined,
    required: args.required ?? false,
    showInForm: args.showInForm ?? false,
    showInCreate: args.showInCreate ?? false
  }
  const batch = editCardType(client, owner)
  const id = await batch.createDoc(core.class.Attribute, core.space.Model, data)
  if (!(await batch.commit()).result) {
    throw new CardTypeError('invalid_card_type_id', 'The card type or tag is no longer active.')
  }
  return { id, key, label }
}

async function renameField (client: TxOperations, owner: Class<Doc>, args: RenameFieldInput): Promise<FieldResult> {
  const attribute = await client.findOne(core.class.Attribute, {
    space: core.space.Model,
    attributeOf: owner._id,
    name: args.key
  })
  if (attribute === undefined) {
    throw new CardTypeError('card_type_field_not_found', 'Use the field key and ownerId from card_master_tag_details.')
  }

  const label = args.label.trim()
  const newLabel = getEmbeddedLabel(label)
  if (attribute.label !== newLabel) {
    const batch = editCardType(client, owner)
    batch.match(core.class.Attribute, {
      _id: attribute._id,
      attributeOf: owner._id,
      name: attribute.name,
      label: attribute.label
    })
    await batch.update(attribute, { label: newLabel })
    if (!(await batch.commit()).result) {
      throw new CardTypeError(
        'card_type_field_changed',
        'The field changed. Reload the card type details before retrying.'
      )
    }
  }
  return { id: attribute._id, key: attribute.name, label }
}

/** Registers workspace model edits for authenticated MCP users with a maintainer role or higher. */
export function registerCardTypeTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  async function execute<T extends FieldInput> (
    args: T,
    operation: (client: TxOperations, owner: Class<Doc>, args: T) => Promise<FieldResult>
  ): Promise<CallToolResult> {
    const { workspace, typeId } = args
    try {
      const { client, role } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
      if (!(roleOrder[role] >= roleOrder[AccountRole.Maintainer])) {
        throw new CardTypeError(
          'card_type_edit_forbidden',
          'Editing card types requires a workspace maintainer or owner.'
        )
      }
      const owner = await client.findOne(core.class.Class, { _id: typeId as Ref<Class<Doc>>, space: core.space.Model })
      if (
        owner === undefined ||
        (owner._class !== card.class.MasterTag && owner._class !== card.class.Tag) ||
        ('removed' in owner && owner.removed === true)
      ) {
        throw new CardTypeError(
          'invalid_card_type_id',
          'Use an active card type or tag ID from card_master_tag_details.'
        )
      }
      return jsonStructuredText({ workspace, typeId, ...(await operation(client, owner, args)) })
    } catch (error) {
      if (error instanceof CardTypeError) {
        return jsonText({ workspace, error: { code: error.code, message: error.message } }, true)
      }
      return jsonText(
        {
          workspace,
          error: {
            code: 'card_type_edit_failed',
            message: 'The operation failed. Verify workspace access and reload the card type details before retrying.'
          }
        },
        true
      )
    }
  }

  const properties = {
    workspace: { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` },
    typeId: { type: 'string', minLength: 1, description: 'Card type or tag ID from card_master_tag_details.' },
    label: { type: 'string', pattern: '\\S', description: 'Display label for the field.' }
  }
  const required = ['workspace', 'typeId', 'label']
  const outputSchema = fromJsonSchema({
    type: 'object',
    properties: {
      workspace: { type: 'string' },
      typeId: { type: 'string' },
      id: { type: 'string' },
      key: { type: 'string' },
      label: { type: 'string' }
    },
    required: ['workspace', 'typeId', 'id', 'key', 'label']
  })
  server.registerTool(
    'card_type_add_field',
    {
      title: 'Add card type field',
      description: `Adds a custom field to an installed card type or tag. The workspace assigns a stable field key. Read card_master_tag_details before adding or retrying. Configure automatic IDs on an installed type in the TraceX Identifier field editor. For card module drafts, see Card identifier prefixes in ${packageAuthoringGuideToolId}.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: fromJsonSchema<AddFieldInput>({
        type: 'object',
        properties: {
          ...properties,
          type: {
            oneOf: [
              {
                type: 'object',
                properties: { kind: { enum: Object.keys(SIMPLE_FIELD_TYPES) } },
                required: ['kind'],
                additionalProperties: false
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'reference' },
                  targetClassId: { type: 'string', minLength: 1, description: 'Existing document class ID.' },
                  multiple: { type: 'boolean', description: 'Allow multiple references.' }
                },
                required: ['kind', 'targetClassId'],
                additionalProperties: false
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'enum' },
                  enumId: { type: 'string', minLength: 1, description: 'Existing workspace enum ID.' }
                },
                required: ['kind', 'enumId'],
                additionalProperties: false
              }
            ]
          },
          description: { type: 'string' },
          required: { type: 'boolean', description: 'Require a value in the card editor.' },
          showInForm: { type: 'boolean' },
          showInCreate: { type: 'boolean' }
        },
        required: [...required, 'type'],
        additionalProperties: false
      }),
      outputSchema
    },
    async (args) => await execute(args, addField)
  )

  server.registerTool(
    'card_type_rename_field',
    {
      title: 'Rename card type field',
      description:
        'Changes the display label of an installed card type or tag field. Use the key and ownerId from card_master_tag_details. The stable key, values and process bindings are preserved. Changes to a parent field are visible on its subtypes.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<RenameFieldInput>({
        type: 'object',
        properties: {
          ...properties,
          typeId: { ...properties.typeId, description: 'The field ownerId from card_master_tag_details.' },
          key: { type: 'string', minLength: 1, description: 'Stable field key from card_master_tag_details.' }
        },
        required: [...required, 'key'],
        additionalProperties: false
      }),
      outputSchema
    },
    async (args) => await execute(args, renameField)
  )
}
