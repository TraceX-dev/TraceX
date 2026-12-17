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
  type IdentifierFormat,
  type Ref,
  type RefTo,
  type TxOperations,
  type Type,
  type TypeDate,
  type TypeIdentifier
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
import { resolveShowWhen, SHOW_WHEN_PROPERTY, VISIBLE_IF_PROPERTY, type ShowWhen } from './field-visibility'
import {
  IDENTIFIER_FORMAT_PROPERTIES,
  IDENTIFIER_FORMAT_SCHEMA,
  resolveIdentifierFormat,
  type IdentifierFormatInput
} from './identifier-field'
import { CardTypeError, findActiveCardType, requireCardTypeEditor } from './type-access'

const DATE_TYPE: TypeDate = {
  _class: core.class.TypeDate,
  label: core.string.Date,
  icon: core.icon.TypeDate,
  mode: DateRangeMode.DATE,
  withShift: true
}

const IDENTIFIER_TYPE: Type<string> = {
  _class: core.class.TypeIdentifier,
  label: core.string.Id,
  icon: core.icon.TypeRef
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
  | ({ kind: 'identifier' } & IdentifierFormatInput)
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
  automationOnly?: boolean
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
  showWhen?: ShowWhen | null
}

interface SetFieldAutomationOnlyInput extends ExistingFieldInput {
  automationOnly: boolean
}

interface ConvertToCheckboxInput extends ExistingFieldInput {
  checkedValue: string
  uncheckedValue: string
}

interface SetFieldRequiredInput extends ExistingFieldInput {
  required: boolean
}

type FieldDefault = string | number | boolean | null

interface SetFieldDefaultInput extends ExistingFieldInput {
  defaultValue: FieldDefault
}

interface SetIdentifierFormatInput extends ExistingFieldInput, IdentifierFormatInput {}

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
  identifierFormat?: IdentifierFormat
}

interface FieldVisibilityResult extends FieldIdentity {
  showInForm: boolean
  showInCreate: boolean
  visibleIf: DocumentQuery<Doc> | null
}

const AUTOMATION_ONLY_PROPERTY = {
  type: 'boolean',
  description: 'Whether only automation may write the field.'
}

async function resolveFieldType (client: TxOperations, batch: ApplyOperations, type: FieldType): Promise<Type<unknown>> {
  switch (type.kind) {
    case 'identifier':
      return IDENTIFIER_TYPE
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
  const identifierFormat =
    args.type.kind === 'identifier' ? resolveIdentifierFormat(client, owner, args.type) : undefined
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
    showInCreate: args.showInCreate ?? false,
    ...(args.automationOnly === undefined ? {} : { automationOnly: args.automationOnly, readonly: args.automationOnly })
  }
  if (identifierFormat !== undefined) {
    Object.assign(data, generatedIdentifierSettings(identifierFormat), { showInPresenter: true })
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
  if (identifierFormat !== undefined) return { id, key, label, identifierFormat }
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
  update: DocumentUpdate<AnyAttribute>,
  batch: ApplyOperations = editCardType(client, owner)
): Promise<void> {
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
  if (args.showInForm === undefined && args.showInCreate === undefined && args.showWhen === undefined) {
    throw new CardTypeError('field_visibility_required', 'Supply showInForm, showInCreate, or showWhen.')
  }
  const attribute = await loadField(client, owner, args.key)
  const inForm = attribute.showInForm === true
  const inCreate = attribute.showInCreate === true
  const showInForm = args.showInForm ?? inForm
  const showInCreate = args.showInCreate ?? inCreate
  const currentFilter = attribute.visibleIf ?? null
  const rule = args.showWhen == null ? undefined : await resolveShowWhen(client, attribute, args.showWhen)
  const visibleIf = args.showWhen === null ? null : (rule?.filter ?? currentFilter)
  const filterChanged = JSON.stringify(visibleIf) !== JSON.stringify(currentFilter)
  if (showInForm !== inForm || showInCreate !== inCreate || filterChanged) {
    const previous: DocumentQuery<AnyAttribute> = {
      showInForm: inForm ? true : { $ne: true },
      showInCreate: inCreate ? true : { $ne: true },
      ...(args.showWhen === undefined ? {} : { modifiedOn: attribute.modifiedOn })
    }
    const update: DocumentUpdate<AnyAttribute> = {
      ...(showInForm === inForm ? {} : { showInForm }),
      ...(showInCreate === inCreate ? {} : { showInCreate })
    }
    if (filterChanged) {
      if (visibleIf === null) update.$unset = { visibleIf: '' }
      else update.visibleIf = visibleIf
    }
    // Serialize Show when writes with field type conversions, including filters on inherited fields.
    const batch = editCardType(client, owner, args.showWhen === undefined ? owner._id : core.class.Attribute)
    if (rule !== undefined) {
      batch.match(core.class.Attribute, { _id: rule.source._id, modifiedOn: rule.source.modifiedOn })
      if (rule.enumeration !== undefined) {
        batch.match(core.class.Enum, { _id: rule.enumeration._id, modifiedOn: rule.enumeration.modifiedOn })
      }
    }
    await updateField(client, owner, attribute, previous, update, batch)
  }
  return { id: attribute._id, key: attribute.name, showInForm, showInCreate, visibleIf }
}

async function setFieldAutomationOnly (
  client: TxOperations,
  owner: Class<Doc>,
  args: SetFieldAutomationOnlyInput
): Promise<FieldIdentity & { automationOnly: boolean }> {
  const attribute = await loadField(client, owner, args.key)
  const { automationOnly } = args
  if (attribute.isCustom !== true || attribute.formula != null || attribute.identifierFormat != null) {
    throw new CardTypeError(
      'field_automation_only_fixed',
      'Automation only is editable on custom, non-generated fields.'
    )
  }
  if ((attribute.automationOnly === true) !== automationOnly || (automationOnly && attribute.readonly !== true)) {
    await updateField(
      client,
      owner,
      attribute,
      { modifiedOn: attribute.modifiedOn },
      { automationOnly, readonly: automationOnly }
    )
  }
  return { id: attribute._id, key: attribute.name, automationOnly }
}

async function convertToCheckbox (
  client: TxOperations,
  owner: Class<Doc>,
  { key, checkedValue, uncheckedValue }: ConvertToCheckboxInput
): Promise<FieldIdentity & { changed: boolean }> {
  const attribute = await loadField(client, owner, key)
  const result = { id: attribute._id, key }
  if (attribute.type._class === core.class.TypeBoolean) return { ...result, changed: false }
  if (attribute.isCustom !== true || attribute.type._class !== core.class.EnumOf) {
    throw new CardTypeError('invalid_checkbox_source', 'Choose a custom Select field.')
  }
  const enumId = (attribute.type as EnumOf).of
  const enumeration = await client.findOne(core.class.Enum, { _id: enumId })
  const options = enumeration?.enumValues ?? []
  if (
    enumeration === undefined ||
    options.length !== 2 ||
    checkedValue === uncheckedValue ||
    !options.includes(checkedValue) ||
    !options.includes(uncheckedValue)
  ) {
    throw new CardTypeError(
      'invalid_checkbox_options',
      'Supply the two exact Select values and their checkbox meanings.'
    )
  }
  const storedDefault: unknown = attribute.defaultValue
  if (storedDefault != null && storedDefault !== checkedValue && storedDefault !== uncheckedValue) {
    throw new CardTypeError('invalid_checkbox_default', 'The field default must match one of the Select values.')
  }

  // Check the base card class so values retained after a card type change or on historical versions are included.
  const path = owner._class === card.class.Tag ? `${owner._id}.${key}` : key
  const storedValues = { [path]: { $exists: true } }
  const visibilityReferences = { [`visibleIf.${key}`]: { $exists: true } }
  const [stored, dependent] = await Promise.all([
    client.findOne(card.class.Card, storedValues),
    client.findOne(core.class.Attribute, visibilityReferences)
  ])
  if (stored !== undefined || dependent !== undefined) {
    throw new CardTypeError(
      'checkbox_conversion_requires_migration',
      'A card value or a Show when rule still uses this Select field. Converting it requires a data or rule migration.'
    )
  }

  const batch = editCardType(client, owner, core.class.Attribute)
  batch.match(core.class.Attribute, { _id: attribute._id, modifiedOn: attribute.modifiedOn, 'type.of': enumId })
  batch.match(core.class.Enum, { _id: enumId, modifiedOn: enumeration.modifiedOn })
  batch.notMatch(card.class.Card, storedValues)
  batch.notMatch(core.class.Attribute, visibilityReferences)
  await batch.update(attribute, {
    type: SIMPLE_FIELD_TYPES.boolean,
    ...(storedDefault == null ? {} : { defaultValue: storedDefault === checkedValue }),
    ...(attribute.index === IndexKind.FullText ? { $unset: { index: '' } } : {})
  })
  if (!(await batch.commit()).result) {
    throw new CardTypeError(
      'card_type_field_changed',
      'The field or its use changed. Reload the card type before retrying.'
    )
  }
  return { ...result, changed: true }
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

async function setFieldDefault (
  client: TxOperations,
  owner: Class<Doc>,
  { key, defaultValue }: SetFieldDefaultInput
): Promise<FieldIdentity & { defaultValue: FieldDefault }> {
  const attribute = await loadField(client, owner, key)
  const type = attribute.type._class
  if (
    attribute.isCustom !== true ||
    attribute.formula != null ||
    attribute.identifierFormat != null ||
    type === core.class.TypeIdentifier
  ) {
    throw new CardTypeError('field_default_fixed', 'Use a custom field with an editable default.')
  }
  const batch = editCardType(client, owner)
  if (defaultValue !== null) {
    if (type === core.class.EnumOf) {
      const enumeration = await client.findOne(core.class.Enum, { _id: (attribute.type as EnumOf).of })
      if (
        enumeration === undefined ||
        typeof defaultValue !== 'string' ||
        !enumeration.enumValues.includes(defaultValue)
      ) {
        throw new CardTypeError(
          'invalid_field_default',
          'Use an exact stored Select option from card_master_tag_details.'
        )
      }
      batch.match(core.class.Enum, { _id: enumeration._id, modifiedOn: enumeration.modifiedOn })
    } else if (!matchesScalarDefault(type, defaultValue)) {
      throw new CardTypeError(
        'invalid_field_default',
        'Supply a value matching the Text, Number, or Checkbox field type.'
      )
    }
  }
  if ((attribute.defaultValue ?? null) !== defaultValue) {
    const update: DocumentUpdate<AnyAttribute> =
      defaultValue === null ? { $unset: { defaultValue: '' } } : { defaultValue }
    await updateField(client, owner, attribute, { modifiedOn: attribute.modifiedOn }, update, batch)
  }
  return { id: attribute._id, key, defaultValue }
}

function matchesScalarDefault (type: AnyAttribute['type']['_class'], value: Exclude<FieldDefault, null>): boolean {
  switch (type) {
    case core.class.TypeString:
      return typeof value === 'string'
    case core.class.TypeNumber:
      return typeof value === 'number' && Number.isFinite(value)
    case core.class.TypeBoolean:
      return typeof value === 'boolean'
    default:
      return false
  }
}

function generatedIdentifierSettings (identifierFormat: IdentifierFormat): Partial<AnyAttribute> {
  return {
    identifierFormat,
    index: IndexKind.FullText,
    readonly: true,
    automationOnly: true,
    required: false,
    showInForm: false,
    showInCreate: false
  }
}

async function setIdentifierFormat (
  client: TxOperations,
  owner: Class<Doc>,
  args: SetIdentifierFormatInput
): Promise<FieldIdentity & { identifierFormat: IdentifierFormat }> {
  const attribute = await loadField(client, owner, args.key)
  if (attribute.isCustom !== true || attribute.type._class !== core.class.TypeIdentifier) {
    throw new CardTypeError(
      'invalid_identifier_field',
      'Use an existing custom Identifier field or add one with kind identifier.'
    )
  }
  if (attribute.identifierFormat == null && (attribute.type as TypeIdentifier).of != null) {
    throw new CardTypeError(
      'identifier_sequence_migration_required',
      'This Identifier uses a legacy sequence. Moving it to a compound counter requires a sequence migration.'
    )
  }
  const identifierFormat = resolveIdentifierFormat(client, owner, args)
  const update: DocumentUpdate<AnyAttribute> = generatedIdentifierSettings(identifierFormat)
  if (attribute.defaultValue != null) update.$unset = { defaultValue: '' }
  const previous = attribute.identifierFormat
  const sameFormat =
    previous?.template === identifierFormat.template &&
    [...previous.groupBy].sort().every((key, index) => key === identifierFormat.groupBy[index]) &&
    previous.groupBy.length === identifierFormat.groupBy.length
  if (
    !sameFormat ||
    attribute.index !== IndexKind.FullText ||
    attribute.readonly !== true ||
    attribute.automationOnly !== true ||
    attribute.required === true ||
    attribute.showInForm === true ||
    attribute.showInCreate === true ||
    attribute.defaultValue != null
  ) {
    await updateField(client, owner, attribute, { modifiedOn: attribute.modifiedOn }, update)
  }
  return { id: attribute._id, key: attribute.name, identifierFormat }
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
  const defaultProperty = {
    type: ['string', 'number', 'boolean', 'null'],
    description: 'Default for new cards. Select fields use an exact stored option. Use null to clear the default.'
  }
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
      enumId: { type: 'string', description: 'Workspace enum linked to the field, when applicable.' },
      identifierFormat: IDENTIFIER_FORMAT_SCHEMA
    },
    required: ['workspace', 'typeId', 'id', 'key', 'label']
  })
  server.registerTool(
    'card_type_add_field',
    {
      title: 'Add card type field',
      description: `Adds a custom field to an installed card type or tag. For an enum field, pass type: { kind: "enum", name, values } to create the enum and field together, or pass type: { kind: "enum", enumId } using an ID from ${LIST_ENUMS_TOOL}. For an Identifier with a simple prefix, pass type: { kind: "identifier", template: "CH-{counter}" } for CH-1 and CH-2. Use "CH-{counter:3}" for the example pattern CH-XXX (CH-001, CH-002). The workspace assigns a stable field key. Read card_master_tag_details before adding or retrying. For card module drafts, see Card identifier prefixes in ${packageAuthoringGuideToolId}.`,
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
              },
              {
                type: 'object',
                properties: { kind: { const: 'identifier' }, ...IDENTIFIER_FORMAT_PROPERTIES },
                required: ['kind', 'template'],
                additionalProperties: false
              }
            ]
          },
          description: { type: 'string' },
          required: requiredProperty,
          automationOnly: AUTOMATION_ONLY_PROPERTY,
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
      title: 'Set card type field visibility',
      description:
        'Sets Show when, Show in public form, or Show when creating a card for an existing field. ' +
        'Use the key and ownerId from card_master_tag_details. To show a field when a checkbox is checked, ' +
        'pass showWhen with its source key, operator "eq", and value true. Pass null to clear Show when. ' +
        'Omitted settings keep their current values. Changes to a parent field apply where it is inherited.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetFieldVisibilityInput>({
        type: 'object',
        properties: { ...existingFieldProperties, ...visibilityProperties, showWhen: SHOW_WHEN_PROPERTY },
        required: ['workspace', 'typeId', 'key'],
        anyOf: [{ required: ['showInForm'] }, { required: ['showInCreate'] }, { required: ['showWhen'] }],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, ...visibilityProperties, visibleIf: VISIBLE_IF_PROPERTY },
        required: ['workspace', 'typeId', 'id', 'key', 'showInForm', 'showInCreate', 'visibleIf']
      })
    },
    async (args) => await execute(args, setFieldVisibility)
  )

  server.registerTool(
    'card_type_set_field_automation_only',
    {
      title: 'Set card type field Automation only',
      description:
        'Sets the Automation only switch on a custom, non-generated field. Use the field key and ownerId from ' +
        'card_master_tag_details. This controls manual editing and does not configure an automation.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetFieldAutomationOnlyInput>({
        type: 'object',
        properties: { ...existingFieldProperties, automationOnly: AUTOMATION_ONLY_PROPERTY },
        required: ['workspace', 'typeId', 'key', 'automationOnly'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, automationOnly: AUTOMATION_ONLY_PROPERTY },
        required: ['workspace', 'typeId', 'id', 'key', 'automationOnly']
      })
    },
    async (args) => await execute(args, setFieldAutomationOnly)
  )

  server.registerTool(
    'card_type_convert_field_to_checkbox',
    {
      title: 'Convert an unused Select field to Checkbox',
      description:
        'Converts a custom two-option Select to a Checkbox in place, preserving its ID and key. Use the key, ownerId ' +
        'and exact option values from card_master_tag_details. Check dependent automations before changing the value ' +
        'type. Stored card values and referencing Show when rules require a separate migration.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<ConvertToCheckboxInput>({
        type: 'object',
        properties: {
          ...existingFieldProperties,
          checkedValue: { type: 'string', description: 'Exact Select option that means checked.' },
          uncheckedValue: { type: 'string', description: 'Exact Select option that means unchecked.' }
        },
        required: ['workspace', 'typeId', 'key', 'checkedValue', 'uncheckedValue'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, changed: { type: 'boolean' } },
        required: ['workspace', 'typeId', 'id', 'key', 'changed']
      })
    },
    async (args) => await execute(args, convertToCheckbox)
  )

  server.registerTool(
    'card_type_set_field_default',
    {
      title: 'Set a card type field default',
      description:
        'Sets or clears the default on an existing custom Text, Number, Checkbox, or Select field. ' +
        'Use the field key and ownerId from card_master_tag_details. For Select use an exact stored option from ' +
        'type.values. Use null to clear the default. Existing card values are preserved.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetFieldDefaultInput>({
        type: 'object',
        properties: { ...existingFieldProperties, defaultValue: defaultProperty },
        required: ['workspace', 'typeId', 'key', 'defaultValue'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, defaultValue: defaultProperty },
        required: ['workspace', 'typeId', 'id', 'key', 'defaultValue']
      })
    },
    async (args) => await execute(args, setFieldDefault)
  )

  server.registerTool(
    'card_type_set_field_identifier_format',
    {
      title: 'Set a card type Identifier format',
      description:
        'Configures the native template and numbering series for an existing custom Identifier field. Use the field ' +
        'key and ownerId from card_master_tag_details. For example, use template CH-{counter:3} for CH-001. ' +
        'Omit groupBy for one numbering series. Existing assigned identifiers are preserved. ' +
        'Fields backed by legacy sequences require a sequence migration.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<SetIdentifierFormatInput>({
        type: 'object',
        properties: { ...existingFieldProperties, ...IDENTIFIER_FORMAT_PROPERTIES },
        required: ['workspace', 'typeId', 'key', 'template'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { ...resultProperties, identifierFormat: IDENTIFIER_FORMAT_SCHEMA },
        required: ['workspace', 'typeId', 'id', 'key', 'identifierFormat']
      })
    },
    async (args) => await execute(args, setIdentifierFormat)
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
