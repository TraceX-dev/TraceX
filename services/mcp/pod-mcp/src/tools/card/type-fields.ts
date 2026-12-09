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

import core, {
  DateRangeMode,
  generateId,
  IndexKind,
  toRank,
  type AnyAttribute,
  type ApplyOperations,
  type ArrOf,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type DocumentUpdate,
  type Enum,
  type EnumOf,
  type Ref,
  type RefTo,
  type TxOperations,
  type Type,
  type TypeDate
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { genRanks, makeRank } from '@hcengineering/rank'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { packageAuthoringGuideToolId } from '../package/tool-ids'
import { ENUM_DEFINITION_PROPERTIES, LIST_ENUMS_TOOL, stageEnum, type EnumDefinition } from './enums'
import { CardTypeError, findActiveCardType, requireCardTypeEditor } from './type-access'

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

type EnumFieldType = { kind: 'enum' } & ({ enumId: string } | EnumDefinition)

type FieldType =
  | { kind: keyof typeof SIMPLE_FIELD_TYPES }
  | { kind: 'reference', targetClassId: string, multiple?: boolean }
  | EnumFieldType

interface FieldInput {
  workspace: string
  typeId: string
}

interface AddFieldInput extends FieldInput {
  label: string
  type: FieldType
  description?: string
  required?: boolean
  showInForm?: boolean
  showInCreate?: boolean
}

interface ExistingFieldInput extends FieldInput {
  key: string
}

interface RenameFieldInput extends ExistingFieldInput {
  label: string
}

interface SetFieldVisibilityInput extends ExistingFieldInput {
  showInForm?: boolean
  showInCreate?: boolean
}

interface SetFieldRequiredInput extends ExistingFieldInput {
  required: boolean
}

interface MoveFieldInput extends ExistingFieldInput {
  beforeKey?: string
  afterKey?: string
}

interface FieldIdentity {
  id: Ref<AnyAttribute>
  key: string
}

interface FieldResult extends FieldIdentity {
  label: string
  enumId?: Ref<Enum>
}

interface FieldVisibilityResult extends FieldIdentity {
  showInForm: boolean
  showInCreate: boolean
}

async function resolveFieldType (client: TxOperations, batch: ApplyOperations, type: FieldType): Promise<Type<unknown>> {
  switch (type.kind) {
    case 'enum': {
      let enumId: Ref<Enum>
      if ('enumId' in type) {
        const target = await client.findOne(core.class.Enum, { _id: type.enumId as Ref<Enum> })
        if (target === undefined) {
          throw new CardTypeError('invalid_enum_id', `Use an enumId from ${LIST_ENUMS_TOOL} in this workspace.`)
        }
        enumId = target._id
        batch.match(core.class.Enum, { _id: enumId })
      } else {
        enumId = (await stageEnum(client, batch, type)).enumId
      }
      const fieldType: EnumOf = {
        _class: core.class.EnumOf,
        label: core.string.Enum,
        icon: core.icon.TypeEnumOf,
        of: enumId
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

function editCardType (client: TxOperations, owner: Class<Doc>, scope: string = owner._id): ApplyOperations {
  return client.apply(scope).match(owner._class, { _id: owner._id, removed: { $ne: true } })
}

async function addField (client: TxOperations, owner: Class<Doc>, args: AddFieldInput): Promise<FieldResult> {
  // Enum field creation shares its transaction scope with standalone enum creation.
  const batch = editCardType(client, owner, args.type.kind === 'enum' ? core.class.Enum : owner._id)
  const type = await resolveFieldType(client, batch, args.type)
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
  const id = await batch.createDoc(core.class.Attribute, core.space.Model, data)
  if (!(await batch.commit()).result) {
    if (args.type.kind === 'enum') {
      throw new CardTypeError(
        'card_type_enum_field_changed',
        `The enum or card type changed. Check ${LIST_ENUMS_TOOL} and card_master_tag_details before retrying.`
      )
    }
    throw new CardTypeError('invalid_card_type_id', 'The card type or tag is no longer active.')
  }
  if (type._class === core.class.EnumOf) return { id, key, label, enumId: (type as EnumOf).of }
  return { id, key, label }
}

async function loadField (client: TxOperations, owner: Class<Doc>, key: string): Promise<AnyAttribute> {
  const attribute = await client.findOne(core.class.Attribute, {
    space: core.space.Model,
    attributeOf: owner._id,
    name: key
  })
  if (attribute === undefined) {
    throw new CardTypeError('card_type_field_not_found', 'Use the field key and ownerId from card_master_tag_details.')
  }
  return attribute
}

async function updateField (
  client: TxOperations,
  owner: Class<Doc>,
  attribute: AnyAttribute,
  previous: DocumentQuery<AnyAttribute>,
  update: DocumentUpdate<AnyAttribute>
): Promise<void> {
  const batch = editCardType(client, owner)
  batch.match(core.class.Attribute, {
    _id: attribute._id,
    attributeOf: owner._id,
    name: attribute.name,
    ...previous
  })
  await batch.update(attribute, update)
  if (!(await batch.commit()).result) {
    throw new CardTypeError(
      'card_type_field_changed',
      'The field changed. Reload the card type details before retrying.'
    )
  }
}

async function renameField (client: TxOperations, owner: Class<Doc>, args: RenameFieldInput): Promise<FieldResult> {
  const attribute = await loadField(client, owner, args.key)
  const label = args.label.trim()
  const newLabel = getEmbeddedLabel(label)
  if (attribute.label !== newLabel) {
    await updateField(client, owner, attribute, { label: attribute.label }, { label: newLabel })
  }
  return { id: attribute._id, key: attribute.name, label }
}

async function setFieldVisibility (
  client: TxOperations,
  owner: Class<Doc>,
  args: SetFieldVisibilityInput
): Promise<FieldVisibilityResult> {
  if (args.showInForm === undefined && args.showInCreate === undefined) {
    throw new CardTypeError('field_visibility_required', 'Supply showInForm, showInCreate, or both.')
  }
  const attribute = await loadField(client, owner, args.key)
  const inForm = attribute.showInForm === true
  const inCreate = attribute.showInCreate === true
  const showInForm = args.showInForm ?? inForm
  const showInCreate = args.showInCreate ?? inCreate
  if (showInForm !== inForm || showInCreate !== inCreate) {
    const previous: DocumentQuery<AnyAttribute> = {
      showInForm: inForm ? true : { $ne: true },
      showInCreate: inCreate ? true : { $ne: true }
    }
    const update: DocumentUpdate<AnyAttribute> = {
      ...(showInForm === inForm ? {} : { showInForm }),
      ...(showInCreate === inCreate ? {} : { showInCreate })
    }
    await updateField(client, owner, attribute, previous, update)
  }
  return { id: attribute._id, key: attribute.name, showInForm, showInCreate }
}

async function setFieldRequired (
  client: TxOperations,
  owner: Class<Doc>,
  args: SetFieldRequiredInput
): Promise<FieldIdentity & { required: boolean }> {
  const attribute = await loadField(client, owner, args.key)
  const required = attribute.required === true
  if (required !== args.required) {
    if (args.required && (attribute.formula != null || attribute.identifierFormat != null)) {
      throw new CardTypeError(
        'generated_field_required',
        'Calculated fields and automatic identifiers cannot be required.'
      )
    }
    await updateField(
      client,
      owner,
      attribute,
      { required: required ? true : { $ne: true }, modifiedOn: attribute.modifiedOn },
      { required: args.required }
    )
  }
  return { id: attribute._id, key: attribute.name, required: args.required }
}

function fieldRank (field?: AnyAttribute): string {
  return field?.rank ?? toRank(field?._id) ?? ''
}

function rankBetween (previous: string, next: string): string | undefined {
  try {
    let rank = makeRank(previous || undefined, next || undefined)
    if (next === '' && previous !== '' && rank.localeCompare(previous) <= 0) {
      rank = makeRank(previous, `${previous}${previous.includes(':') ? '' : ':'}z`)
    }
    if (rank.localeCompare(previous) > 0 && (next === '' || rank.localeCompare(next) < 0)) return rank
  } catch {
    // Older fields can have ID-derived ranks that cannot be parsed as LexoRank values.
  }
}

async function moveField (
  client: TxOperations,
  owner: Class<Doc>,
  args: MoveFieldInput
): Promise<FieldIdentity & { order: string[] }> {
  const { beforeKey, afterKey, key } = args
  const anchorKey = beforeKey ?? afterKey
  if (anchorKey === undefined || (beforeKey !== undefined && afterKey !== undefined) || anchorKey === key) {
    throw new CardTypeError('invalid_field_position', 'Supply either beforeKey or afterKey for a different field.')
  }
  const query: DocumentQuery<AnyAttribute> = { space: core.space.Model, attributeOf: owner._id }
  const fields = await client.findAll(core.class.Attribute, query)
  fields.sort((a, b) => fieldRank(a).localeCompare(fieldRank(b)) || a._id.localeCompare(b._id))
  const field = fields.find(({ name }) => name === key)
  const ordered = fields.filter(({ name }) => name !== key)
  const anchor = ordered.findIndex(({ name }) => name === anchorKey)
  if (field === undefined || anchor === -1) {
    throw new CardTypeError('card_type_field_not_found', 'Both field keys must belong to the supplied ownerId.')
  }
  const index = beforeKey !== undefined ? anchor : anchor + 1
  ordered.splice(index, 0, field)
  const result = { id: field._id, key, order: ordered.map(({ name }) => name) }

  const previous = fieldRank(ordered[index - 1])
  const next = fieldRank(ordered[index + 1])
  const currentRank = fieldRank(field)
  if (fields[index]?._id === field._id && currentRank !== previous && currentRank !== next) return result
  const rank = rankBetween(previous, next)
  const batch = editCardType(client, owner)
  batch.notMatch(core.class.Attribute, { ...query, _id: { $nin: fields.map(({ _id }) => _id) } })
  for (const current of fields) {
    batch.match(core.class.Attribute, {
      ...query,
      _id: current._id,
      rank: current.rank === undefined ? { $exists: false } : current.rank
    })
  }
  if (rank !== undefined) {
    await batch.update(field, { rank })
  } else {
    const ranks = genRanks(ordered.length)
    for (const [index, current] of ordered.entries()) await batch.update(current, { rank: ranks[index] })
  }
  if (!(await batch.commit()).result) {
    throw new CardTypeError(
      'card_type_field_changed',
      'Field order changed. Reload the card type details before retrying.'
    )
  }
  return result
}

/** Registers workspace model edits for authenticated MCP users with a maintainer role or higher. */
export function registerCardTypeTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  async function execute<T extends FieldInput, R extends FieldIdentity> (
    args: T,
    operation: (client: TxOperations, owner: Class<Doc>, args: T) => Promise<R>
  ): Promise<CallToolResult> {
    const { workspace, typeId } = args
    try {
      const { client, role } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
      requireCardTypeEditor(role)
      const owner = await findActiveCardType(client, typeId)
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

  const typeProperties = {
    workspace: { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` },
    typeId: { type: 'string', minLength: 1, description: 'Card type or tag ID from card_master_tag_details.' }
  }
  const existingFieldProperties = {
    ...typeProperties,
    typeId: { ...typeProperties.typeId, description: 'The field ownerId from card_master_tag_details.' },
    key: { type: 'string', minLength: 1, description: 'Stable field key from card_master_tag_details.' }
  }
  const label = { type: 'string', pattern: '\\S', description: 'Display label for the field.' }
  const visibilityProperties = {
    showInForm: { type: 'boolean', description: 'Show in public form. Set false to switch it off.' },
    showInCreate: { type: 'boolean', description: 'Show when creating a card. Set false to switch it off.' }
  }
  const requiredProperty = { type: 'boolean', description: 'Whether the field must have a value.' }
  const resultProperties = {
    workspace: { type: 'string' },
    typeId: { type: 'string' },
    id: { type: 'string' },
    key: { type: 'string' }
  }
  const outputSchema = fromJsonSchema({
    type: 'object',
    properties: {
      ...resultProperties,
      label: { type: 'string' },
      enumId: { type: 'string', description: 'Workspace enum linked to the field, when applicable.' }
    },
    required: ['workspace', 'typeId', 'id', 'key', 'label']
  })
  server.registerTool(
    'card_type_add_field',
    {
      title: 'Add card type field',
      description: `Adds a custom field to an installed card type or tag. For an enum field, pass type: { kind: "enum", name, values } to create the enum and field together, or pass type: { kind: "enum", enumId } using an ID from ${LIST_ENUMS_TOOL}. The workspace assigns a stable field key. Read card_master_tag_details before adding or retrying. Configure automatic IDs on an installed type in the TraceX Identifier field editor. For card module drafts, see Card identifier prefixes in ${packageAuthoringGuideToolId}.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: fromJsonSchema<AddFieldInput>({
        type: 'object',
        properties: {
          ...typeProperties,
          label,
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
              },
              {
                type: 'object',
                properties: { kind: { const: 'enum' }, ...ENUM_DEFINITION_PROPERTIES },
                required: ['kind', 'name', 'values'],
                additionalProperties: false
              }
            ]
          },
          description: { type: 'string' },
          required: requiredProperty,
          ...visibilityProperties
        },
        required: ['workspace', 'typeId', 'label', 'type'],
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
          ...existingFieldProperties,
          label
        },
        required: ['workspace', 'typeId', 'key', 'label'],
        additionalProperties: false
      }),
      outputSchema
    },
    async (args) => await execute(args, renameField)
  )

  server.registerTool(
    'card_type_set_field_visibility',
    {
      title: 'Set card type field form visibility',
      description:
        'Sets Show in public form and Show when creating a card for an existing field on a card type or tag. ' +
        'Use the field key and ownerId from card_master_tag_details. Supply either switch or both. ' +
        'A switch omitted from the request keeps its current setting. Changes to a parent field apply where it is inherited.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetFieldVisibilityInput>({
        type: 'object',
        properties: { ...existingFieldProperties, ...visibilityProperties },
        required: ['workspace', 'typeId', 'key'],
        anyOf: [{ required: ['showInForm'] }, { required: ['showInCreate'] }],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, ...visibilityProperties },
        required: ['workspace', 'typeId', 'id', 'key', 'showInForm', 'showInCreate']
      })
    },
    async (args) => await execute(args, setFieldVisibility)
  )

  server.registerTool(
    'card_type_set_field_required',
    {
      title: 'Set card type field requirement',
      description:
        'Make an existing card type or tag field mandatory or optional. Use its key and ownerId from ' +
        'card_master_tag_details. Mandatory card type fields shown in the creation form are validated at creation.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetFieldRequiredInput>({
        type: 'object',
        properties: { ...existingFieldProperties, required: requiredProperty },
        required: ['workspace', 'typeId', 'key', 'required'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, required: requiredProperty },
        required: ['workspace', 'typeId', 'id', 'key', 'required']
      })
    },
    async (args) => await execute(args, setFieldRequired)
  )

  server.registerTool(
    'card_type_move_field',
    {
      title: 'Reorder a card type field',
      description:
        'Move a field directly before or after another field with the same ownerId. Use the stable keys and ownerId ' +
        'from card_master_tag_details. Returns ordered field keys for that owner.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<MoveFieldInput>({
        type: 'object',
        properties: {
          ...existingFieldProperties,
          beforeKey: { type: 'string', minLength: 1, description: 'Put the field directly above this key.' },
          afterKey: { type: 'string', minLength: 1, description: 'Put the field directly below this key.' }
        },
        required: ['workspace', 'typeId', 'key'],
        oneOf: [{ required: ['beforeKey'] }, { required: ['afterKey'] }],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, order: { type: 'array', items: { type: 'string' } } },
        required: ['workspace', 'typeId', 'id', 'key', 'order']
      })
    },
    async (args) => await execute(args, moveField)
  )
}
