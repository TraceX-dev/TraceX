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

import card, { type MasterTag, type Tag } from '@hcengineering/card'
import core, {
  AccountRole,
  ClassifierKind,
  compileIdentifierFormat,
  Hierarchy,
  IndexKind,
  MeasureMetricsContext,
  TxOperations,
  type AnyAttribute,
  type Client,
  type Enum,
  type EnumOf,
  type Ref,
  type TxApplyIf,
  type TxUpdateDoc,
  type TypeIdentifier
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { genRanks } from '@hcengineering/rank'
import view from '@hcengineering/view'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerCardEnumTools } from '../tools/card/enums'
import { registerCardTypeDefinitionTools } from '../tools/card/type-definitions'
import { registerCardTypeTools } from '../tools/card/type-fields'
import { registerCardTypeTagTools } from '../tools/card/type-tags'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const TYPE_ID = 'custom-card-type' as Ref<MasterTag>
const FIELD_KEY = 'existingField'
const ADD_TOOL = 'card_type_add_field'
const RENAME_TOOL = 'card_type_rename_field'
const SET_VISIBILITY_TOOL = 'card_type_set_field_visibility'
const SET_AUTOMATION_ONLY_TOOL = 'card_type_set_field_automation_only'
const CONVERT_TO_CHECKBOX_TOOL = 'card_type_convert_field_to_checkbox'
const SET_DEFAULT_TOOL = 'card_type_set_field_default'
const SET_IDENTIFIER_FORMAT_TOOL = 'card_type_set_field_identifier_format'
const CREATE_TAG_TOOL = 'card_type_create_tag'
const CREATE_ENUM_TOOL = 'card_create_enum'
const LIST_ENUMS_TOOL = 'card_list_enums'
const SET_REQUIRED_TOOL = 'card_type_set_field_required'
const MOVE_FIELD_TOOL = 'card_type_move_field'
const SET_TAG_PARENT_TOOL = 'card_type_set_tag_parent'
const CREATE_TYPE_TOOL = 'card_type_create'
const SET_ICON_TOOL = 'card_type_set_icon'

function fixture (
  role: AccountRole = AccountRole.Maintainer,
  fieldOwnerId: string = TYPE_ID,
  fieldSettings: Partial<AnyAttribute> = {}
): {
  call: (name: string, input: Record<string, unknown>) => Promise<CallToolResult>
  getConnection: jest.Mock
  findAll: jest.Mock
  findOne: jest.Mock
  hierarchy: Hierarchy
  tx: jest.Mock
  stat: jest.Mock
  put: jest.Mock
} {
  const tx = jest.fn().mockResolvedValue({ success: true, serverTime: 0 })
  const findAll = jest.fn().mockResolvedValue([])
  const findOne = jest.fn(async (clazz: string, query: { _id?: string, attributeOf?: string, name?: string }) => {
    if (clazz === core.class.Class && query._id === TYPE_ID) {
      return { _id: TYPE_ID, _class: card.class.MasterTag, space: core.space.Model }
    }
    if (clazz === core.class.Attribute && query.attributeOf === fieldOwnerId && query.name === FIELD_KEY) {
      return {
        _id: 'field-id',
        _class: core.class.Attribute,
        space: core.space.Model,
        attributeOf: fieldOwnerId,
        name: FIELD_KEY,
        label: getEmbeddedLabel('Original label'),
        ...fieldSettings
      }
    }
    return undefined
  })
  const hierarchy = new Hierarchy()
  const transport: Partial<Client> = {
    tx,
    findAll,
    findOne: findOne as Client['findOne'],
    getHierarchy: () => hierarchy
  }
  const stat = jest.fn()
  const put = jest.fn()
  const storage: Partial<WorkspaceConnection['storage']> = { stat, put }
  const connection: Partial<WorkspaceConnection> = {
    role,
    client: new TxOperations(transport as Client, core.account.System),
    storage: storage as WorkspaceConnection['storage'],
    workspaceIds: { uuid: 'workspace' as WorkspaceConnection['workspace'], url: 'workspace-url' }
  }
  const getConnection = jest.fn().mockResolvedValue(connection)
  const manager: Partial<WorkspaceManager> = { getConnection }
  const auth: Partial<TraceXAuthInfo> = {
    extra: {
      account: '00000000-0000-4000-8000-000000000001',
      accountToken: 'test-token',
      connectionId: 'connection',
      workspaceId: 'workspace'
    }
  }
  const registerTool = jest.fn()
  const server: Partial<McpServer> = { registerTool }
  registerCardEnumTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  registerCardTypeTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  registerCardTypeTagTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  registerCardTypeDefinitionTools(
    server as McpServer,
    auth as TraceXAuthInfo,
    manager as WorkspaceManager,
    new MeasureMetricsContext('card-type-test', {})
  )
  return {
    call: async (name, input) => {
      const invoke = registerTool.mock.calls.find(([id]) => id === name)?.[2] as (
        args: Record<string, unknown>
      ) => Promise<CallToolResult>
      const args = name === CREATE_TYPE_TOOL ? input : { typeId: TYPE_ID, ...input }
      return await invoke({ workspace: 'workspace', ...args })
    },
    getConnection,
    findAll,
    findOne,
    hierarchy,
    tx,
    stat,
    put
  }
}

describe('MCP card type field editing', () => {
  it('creates a native custom field with a generated key in the selected workspace model', async () => {
    const ws = fixture()
    const result = await ws.call(ADD_TOOL, {
      label: ' Reference number ',
      type: { kind: 'string' },
      showInCreate: true
    })
    expect(ws.getConnection).toHaveBeenCalledWith('test-token', 'workspace', 'workspace')
    expect(result.isError).toBeUndefined()
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toContainEqual({
      _class: card.class.MasterTag,
      query: { _id: TYPE_ID, removed: { $ne: true } }
    })
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: core.class.Attribute,
        objectSpace: core.space.Model,
        objectId: expect.any(String),
        attributes: expect.objectContaining({
          attributeOf: TYPE_ID,
          name: expect.stringMatching(/^custom/),
          label: getEmbeddedLabel('Reference number'),
          isCustom: true,
          type: expect.objectContaining({ _class: core.class.TypeString }),
          showInCreate: true
        })
      })
    ])
    expect(result.structuredContent).toMatchObject({
      workspace: 'workspace',
      typeId: TYPE_ID,
      id: transaction.txes[0].objectId,
      key: expect.stringMatching(/^custom/),
      label: 'Reference number'
    })
  })

  it('renames the declared field with a conditional label-only update', async () => {
    const ws = fixture(AccountRole.Owner)
    const result = await ws.call(RENAME_TOOL, { key: FIELD_KEY, label: 'Renamed' })
    expect(result.structuredContent).toMatchObject({ id: 'field-id', key: FIELD_KEY, label: 'Renamed' })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toContainEqual({
      _class: core.class.Attribute,
      query: { _id: 'field-id', attributeOf: TYPE_ID, name: FIELD_KEY, label: getEmbeddedLabel('Original label') }
    })
    expect(transaction.txes).toEqual([
      expect.objectContaining({ objectId: 'field-id', operations: { label: getEmbeddedLabel('Renamed') } })
    ])
  })

  it('creates a native enum and its Select field in the same conditional transaction', async () => {
    const ws = fixture()
    const result = await ws.call(ADD_TOOL, {
      label: 'Priority',
      type: { kind: 'enum', name: ' Ticket priority ', values: [' Low ', 'High'] }
    })
    expect(result.isError).toBeUndefined()
    expect(ws.tx).toHaveBeenCalledTimes(1)
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    const [enumeration, field] = transaction.txes
    expect(transaction.notMatch).toContainEqual({
      _class: core.class.Enum,
      query: { space: core.space.Model, name: 'Ticket priority' }
    })
    expect(enumeration).toMatchObject({
      objectClass: core.class.Enum,
      objectSpace: core.space.Model,
      attributes: { name: 'Ticket priority', enumValues: ['Low', 'High'] }
    })
    expect(field).toMatchObject({
      objectClass: core.class.Attribute,
      attributes: { attributeOf: TYPE_ID, type: { _class: core.class.EnumOf, of: enumeration.objectId } }
    })
    expect(result.structuredContent).toMatchObject({ id: field.objectId, enumId: enumeration.objectId })
  })

  it('links a field to an existing enum by ID and writes only the attribute', async () => {
    const ws = fixture()
    const findOne = ws.findOne.getMockImplementation()
    ws.findOne.mockImplementation(async (clazz, query) =>
      clazz === core.class.Enum && query._id === 'existing-enum'
        ? { _id: 'existing-enum' }
        : await findOne?.(clazz, query)
    )
    const result = await ws.call(ADD_TOOL, { label: 'Priority', type: { kind: 'enum', enumId: 'existing-enum' } })
    expect(result.structuredContent).toMatchObject({ enumId: 'existing-enum' })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: core.class.Attribute,
        attributes: expect.objectContaining({ type: expect.objectContaining({ of: 'existing-enum' }) })
      })
    ])
  })

  it('rejects option labels that become duplicates after trimming', async () => {
    const ws = fixture()
    const result = await ws.call(ADD_TOOL, {
      label: 'Priority',
      type: { kind: 'enum', name: 'Priority', values: ['High', ' High '] }
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('invalid_enum_definition')
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it('rejects a rename through an inheriting type', async () => {
    const ws = fixture(AccountRole.Maintainer, 'parent-type')
    const result = await ws.call(RENAME_TOOL, { key: FIELD_KEY, label: 'Renamed' })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('card_type_field_not_found') })
    ])
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it.each([
    [
      { showInForm: false, showInCreate: false },
      { showInForm: false, showInCreate: false }
    ],
    [{ showInForm: false }, { showInForm: false, showInCreate: true }],
    [{ showInCreate: false }, { showInForm: true, showInCreate: false }]
  ])('switches off the requested form visibility flags (%j)', async (update, flags) => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { showInForm: true, showInCreate: true })
    const result = await ws.call(SET_VISIBILITY_TOOL, { key: FIELD_KEY, ...update })
    expect(result.structuredContent).toMatchObject({ id: 'field-id', key: FIELD_KEY, ...flags })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toContainEqual({
      _class: core.class.Attribute,
      query: { _id: 'field-id', attributeOf: TYPE_ID, name: FIELD_KEY, showInForm: true, showInCreate: true }
    })
    expect(transaction.txes).toEqual([expect.objectContaining({ objectId: 'field-id', operations: update })])
  })

  it('treats unset visibility flags on older fields as off', async () => {
    const ws = fixture()
    const result = await ws.call(SET_VISIBILITY_TOOL, { key: FIELD_KEY, showInForm: false, showInCreate: false })
    expect(result.structuredContent).toMatchObject({ showInForm: false, showInCreate: false })
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it('reports a conflicting visibility edit instead of overwriting it', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { showInForm: true })
    ws.tx.mockResolvedValueOnce({ success: false, serverTime: 0 })
    const result = await ws.call(SET_VISIBILITY_TOOL, { key: FIELD_KEY, showInForm: false })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('card_type_field_changed')
  })

  it('sets a checkbox Show when filter without modifying the form visibility switches', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { showInCreate: true, modifiedOn: 10 })
    const checkbox: Partial<AnyAttribute> = {
      _id: 'checkbox-field' as Ref<AnyAttribute>,
      name: 'relatedProduct',
      type: { _class: core.class.TypeBoolean, label: core.string.Boolean },
      modifiedOn: 10
    }
    jest.spyOn(ws.hierarchy, 'findAttribute').mockReturnValue(checkbox as AnyAttribute)
    const result = await ws.call(SET_VISIBILITY_TOOL, {
      key: FIELD_KEY,
      showWhen: { key: 'relatedProduct', operator: 'eq', value: true }
    })
    expect(result.structuredContent).toMatchObject({ showInCreate: true, visibleIf: { relatedProduct: true } })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toContainEqual({
      _class: core.class.Attribute,
      query: { _id: 'checkbox-field', modifiedOn: 10 }
    })
    expect(transaction.txes).toEqual([expect.objectContaining({ operations: { visibleIf: { relatedProduct: true } } })])
  })

  it('clears a Show when filter from the attribute model', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { visibleIf: { relatedProduct: true }, modifiedOn: 10 })
    const result = await ws.call(SET_VISIBILITY_TOOL, { key: FIELD_KEY, showWhen: null })
    expect(result.structuredContent).toMatchObject({ visibleIf: null })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([expect.objectContaining({ operations: { $unset: { visibleIf: '' } } })])
  })

  it('updates the Automation only switch and its editing restriction together', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { isCustom: true, modifiedOn: 10 })
    const result = await ws.call(SET_AUTOMATION_ONLY_TOOL, { key: FIELD_KEY, automationOnly: true })
    expect(result.structuredContent).toMatchObject({ automationOnly: true })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({ operations: { automationOnly: true, readonly: true } })
    ])
  })

  it.each(['Open', 'open', null])('validates and saves an exact Select default (%s)', async (defaultValue) => {
    const type: EnumOf = { _class: core.class.EnumOf, label: core.string.Enum, of: 'statuses' as Ref<Enum> }
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, {
      isCustom: true,
      type,
      defaultValue: 'Closed',
      modifiedOn: 10
    })
    const findCurrent = ws.findOne.getMockImplementation()
    ws.findOne.mockImplementation(async (clazz, query) => {
      if (clazz === core.class.Enum) return { _id: 'statuses', enumValues: ['Open', 'Closed'], modifiedOn: 11 }
      return await findCurrent?.(clazz, query)
    })
    const result = await ws.call(SET_DEFAULT_TOOL, { key: FIELD_KEY, defaultValue })
    if (defaultValue === 'open') {
      expect(result.content).toEqual([
        expect.objectContaining({ text: expect.stringContaining('invalid_field_default') })
      ])
      expect(ws.tx).not.toHaveBeenCalled()
    } else {
      expect(result.structuredContent).toMatchObject({ key: FIELD_KEY, defaultValue })
      const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
      const operations = defaultValue === null ? { $unset: { defaultValue: '' } } : { defaultValue }
      expect(transaction.txes).toEqual([expect.objectContaining({ objectId: 'field-id', operations })])
      if (defaultValue !== null) {
        expect(transaction.match).toContainEqual({
          _class: core.class.Enum,
          query: { _id: 'statuses', modifiedOn: 11 }
        })
      }
    }
  })

  it('adds a generated Identifier using the native three-digit counter', async () => {
    const ws = fixture()
    const result = await ws.call(ADD_TOOL, {
      label: 'Change ID',
      type: { kind: 'identifier', template: 'CH-{counter:3}' }
    })
    const identifierFormat = { template: 'CH-{counter:3}', groupBy: [] }
    expect(result.structuredContent).toMatchObject({ label: 'Change ID', identifierFormat })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({
          type: expect.objectContaining({ _class: core.class.TypeIdentifier }),
          identifierFormat,
          readonly: true,
          automationOnly: true,
          showInCreate: false,
          showInForm: false,
          required: false
        })
      })
    ])
    const id = compileIdentifierFormat(identifierFormat, () => false)(() => undefined)
    expect(id?.render(1)).toBe('CH-001')
    expect(id?.render(2)).toBe('CH-002')
  })

  it('configures an existing Identifier in place and rejects a format without a counter', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, {
      isCustom: true,
      type: { _class: core.class.TypeIdentifier, label: core.string.Id },
      defaultValue: 'OLD-1',
      modifiedOn: 10
    })
    const invalid = await ws.call(SET_IDENTIFIER_FORMAT_TOOL, { key: FIELD_KEY, template: 'CH-XXX' })
    expect(invalid.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('invalid_identifier_format') })
    ])
    expect(ws.tx).not.toHaveBeenCalled()
    const result = await ws.call(SET_IDENTIFIER_FORMAT_TOOL, { key: FIELD_KEY, template: 'CH-{counter:3}' })
    expect(result.structuredContent).toMatchObject({ key: FIELD_KEY, id: 'field-id' })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectId: 'field-id',
        operations: expect.objectContaining({
          identifierFormat: { template: 'CH-{counter:3}', groupBy: [] },
          $unset: { defaultValue: '' }
        })
      })
    ])
  })

  it('preserves an existing legacy sequence when a compound format is requested', async () => {
    const type: TypeIdentifier = {
      _class: core.class.TypeIdentifier,
      label: core.string.Id,
      of: 'legacy-sequence' as NonNullable<TypeIdentifier['of']>
    }
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { isCustom: true, type })
    const result = await ws.call(SET_IDENTIFIER_FORMAT_TOOL, { key: FIELD_KEY, template: 'CH-{counter:3}' })
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('identifier_sequence_migration_required') })
    ])
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it.each([false, true])('converts a Select only if it has no stored values (stored values: %s)', async (hasValues) => {
    const type: EnumOf = { _class: core.class.EnumOf, label: core.string.Enum, of: 'yes-no' as Ref<Enum> }
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, {
      isCustom: true,
      type,
      defaultValue: 'No',
      index: IndexKind.FullText,
      modifiedOn: 10
    })
    const findCurrent = ws.findOne.getMockImplementation()
    ws.findOne.mockImplementation(async (clazz, query) => {
      if (clazz === core.class.Enum) return { _id: 'yes-no', enumValues: ['Yes', 'No'], modifiedOn: 10 }
      if (clazz === card.class.Card && hasValues) return { _id: 'historical-card', isLatest: false }
      return await findCurrent?.(clazz, query)
    })
    const result = await ws.call(CONVERT_TO_CHECKBOX_TOOL, {
      key: FIELD_KEY,
      checkedValue: 'Yes',
      uncheckedValue: 'No'
    })
    expect(ws.findOne).toHaveBeenCalledWith(card.class.Card, { [FIELD_KEY]: { $exists: true } }, undefined)
    if (hasValues) {
      expect(result.content).toEqual([
        expect.objectContaining({ text: expect.stringContaining('checkbox_conversion_requires_migration') })
      ])
      expect(ws.tx).not.toHaveBeenCalled()
    } else {
      expect(result.structuredContent).toMatchObject({ id: 'field-id', key: FIELD_KEY, changed: true })
      const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
      expect(transaction.notMatch).toContainEqual({
        _class: card.class.Card,
        query: { [FIELD_KEY]: { $exists: true } }
      })
      expect(transaction.txes).toEqual([
        expect.objectContaining({
          objectId: 'field-id',
          operations: {
            type: expect.objectContaining({ _class: core.class.TypeBoolean }),
            defaultValue: false,
            $unset: { index: '' }
          }
        })
      ])
    }
  })

  it('rejects schema edits by a workspace member without a maintainer role', async () => {
    const ws = fixture(AccountRole.User)
    const result = await ws.call(ADD_TOOL, { label: 'New field', type: { kind: 'string' } })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('card_type_edit_forbidden') })
    ])
    expect(ws.findOne).not.toHaveBeenCalled()
    expect(ws.tx).not.toHaveBeenCalled()
  })
})

describe('MCP card type field order and requirements', () => {
  it.each([
    [undefined, true],
    [true, false]
  ])('changes Mandatory from %s to %s', async (previous, required) => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { required: previous, modifiedOn: 10 })
    const result = await ws.call(SET_REQUIRED_TOOL, { key: FIELD_KEY, required })
    expect(result.structuredContent).toMatchObject({ key: FIELD_KEY, required })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toContainEqual({
      _class: core.class.Attribute,
      query: {
        _id: 'field-id',
        name: FIELD_KEY,
        attributeOf: TYPE_ID,
        required: previous ?? { $ne: true },
        modifiedOn: 10
      }
    })
    expect(transaction.txes).toEqual([expect.objectContaining({ operations: { required } })])
  })

  it('rejects making a calculated field required', async () => {
    const ws = fixture(AccountRole.Maintainer, TYPE_ID, { formula: '1 + 1' })
    const result = await ws.call(SET_REQUIRED_TOOL, { key: FIELD_KEY, required: true })
    expect(JSON.stringify(result.content)).toContain('generated_field_required')
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it.each([false, true])('moves a field directly below its anchor with matching neighbor ranks = %s', async (tied) => {
    const ws = fixture()
    const [first, second, third] = genRanks(3)
    const fields: Array<Partial<AnyAttribute>> = [
      { _id: 'a' as Ref<AnyAttribute>, name: 'changeOwner', rank: first },
      { _id: 'b' as Ref<AnyAttribute>, name: 'reviewer', rank: tied ? first : second },
      { _id: 'c' as Ref<AnyAttribute>, name: 'qualityManager', rank: third }
    ]
    ws.findAll.mockResolvedValue(
      fields.map((field) => ({ _class: core.class.Attribute, space: core.space.Model, ...field }))
    )
    const result = await ws.call(MOVE_FIELD_TOOL, { key: 'qualityManager', afterKey: 'changeOwner' })
    expect(result.structuredContent).toMatchObject({ order: ['changeOwner', 'qualityManager', 'reviewer'] })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toHaveLength(4)
    expect(transaction.txes).toHaveLength(tied ? 3 : 1)
    const savedRanks = new Map(fields.map(({ _id, rank }) => [_id, rank ?? '']))
    for (const tx of transaction.txes) {
      expect(tx).toMatchObject({ operations: { rank: expect.any(String) } })
      const update = tx as TxUpdateDoc<AnyAttribute>
      savedRanks.set(update.objectId, update.operations.rank ?? '')
    }
    expect([...savedRanks].sort((a, b) => a[1].localeCompare(b[1])).map(([id]) => id)).toEqual(['a', 'c', 'b'])
  })
})

describe('MCP card type definition editing', () => {
  it('creates a model card type and uses the same parent and name to detect a retry', async () => {
    const ws = fixture()
    const result = await ws.call(CREATE_TYPE_TOOL, { name: ' Quality review ' })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: card.class.MasterTag,
        objectSpace: core.space.Model,
        attributes: expect.objectContaining({
          extends: card.class.Card,
          kind: ClassifierKind.CLASS,
          label: getEmbeddedLabel('Quality review'),
          icon: card.icon.MasterTag
        })
      })
    ])
    const id = transaction.txes[0].objectId
    expect(result.structuredContent).toMatchObject({ id, created: true })
    ws.findOne.mockResolvedValueOnce({ _id: id })
    expect((await ws.call(CREATE_TYPE_TOOL, { name: 'Quality review' })).structuredContent).toMatchObject({
      id,
      created: false
    })
    expect(ws.tx).toHaveBeenCalledTimes(1)
  })

  it('stores an uploaded PNG as the type icon and returns a reusable workspace blob ID', async () => {
    const ws = fixture()
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII='
    const result = await ws.call(SET_ICON_TOOL, { icon: { contentType: 'image/png', base64: png } })
    const output = result.structuredContent
    const blobId = typeof output === 'object' && output !== null && 'iconColor' in output ? output.iconColor : undefined
    expect(blobId).toEqual(expect.stringMatching(/^card-type-icon-[0-9a-f]{64}$/))
    expect(ws.put).toHaveBeenCalledWith(
      expect.anything(),
      { uuid: 'workspace', url: 'workspace-url' },
      blobId,
      Buffer.from(png, 'base64'),
      'image/png',
      68
    )
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({ objectId: TYPE_ID, operations: { icon: view.ids.IconWithEmoji, color: blobId } })
    ])
    ws.stat.mockResolvedValueOnce({ _id: blobId, contentType: 'image/png' })
    expect((await ws.call(SET_ICON_TOOL, { icon: { blobId } })).structuredContent).toMatchObject({ iconColor: blobId })
    expect(ws.put).toHaveBeenCalledTimes(1)
  })

  it('stores an emoji as Unicode code points and checks write access before uploading', async () => {
    const ws = fixture()
    const result = await ws.call(SET_ICON_TOOL, { icon: { emoji: '⚠️' } })
    expect(result.structuredContent).toMatchObject({ iconColor: [0x26a0, 0xfe0f] })
    expect(ws.stat).not.toHaveBeenCalled()
    const member = fixture(AccountRole.User)
    const forbidden = await member.call(SET_ICON_TOOL, { icon: { blobId: 'image' } })
    expect(JSON.stringify(forbidden.content)).toContain('card_type_edit_forbidden')
    expect(member.stat).not.toHaveBeenCalled()
  })
})

describe('MCP workspace enums', () => {
  it('creates a standalone enum and returns its ID', async () => {
    const ws = fixture()
    const result = await ws.call(CREATE_ENUM_TOOL, { name: 'Priority', values: ['Low', 'High'] })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: core.class.Enum,
        attributes: { name: 'Priority', enumValues: ['Low', 'High'] }
      })
    ])
    expect(result.structuredContent).toMatchObject({ enumId: transaction.txes[0].objectId, created: true })
  })

  it('returns the ID of a matching enum without writing and rejects a conflicting definition', async () => {
    const ws = fixture()
    ws.findAll.mockResolvedValue([{ _id: 'priority-enum', name: 'Priority', enumValues: ['Low', 'High'] }])
    const existing = await ws.call(CREATE_ENUM_TOOL, { name: 'Priority', values: ['Low', 'High'] })
    expect(existing.structuredContent).toMatchObject({ enumId: 'priority-enum', created: false })
    const conflict = await ws.call(CREATE_ENUM_TOOL, { name: 'Priority', values: ['High', 'Low'] })
    expect(conflict.isError).toBe(true)
    expect(JSON.stringify(conflict.content)).toContain('enum_name_conflict')
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it('lets members discover enum IDs and values but restricts standalone creation to maintainers', async () => {
    const ws = fixture(AccountRole.User)
    ws.findAll.mockResolvedValue([{ _id: 'priority-enum', name: 'Priority', enumValues: ['Low', 'High'] }])
    const result = await ws.call(LIST_ENUMS_TOOL, { name: 'Priority' })
    expect(ws.findAll).toHaveBeenCalledWith(core.class.Enum, { space: core.space.Model, name: 'Priority' }, undefined)
    expect(result.structuredContent).toMatchObject({
      enums: [{ enumId: 'priority-enum', name: 'Priority', values: ['Low', 'High'] }]
    })
    const forbidden = await ws.call(CREATE_ENUM_TOOL, { name: 'Priority', values: ['Low', 'High'] })
    expect(forbidden.isError).toBe(true)
    expect(JSON.stringify(forbidden.content)).toContain('card_type_edit_forbidden')
    expect(ws.tx).not.toHaveBeenCalled()
  })
})

describe('MCP card type tag creation', () => {
  it('creates a tag mixin with the requested display name and no required description', async () => {
    const ws = fixture()
    const result = await ws.call(CREATE_TAG_TOOL, { parentId: TYPE_ID, name: ' Review: legal ' })
    expect(result.isError).toBeUndefined()
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: card.class.Tag,
        objectSpace: core.space.Model,
        attributes: expect.objectContaining({
          extends: TYPE_ID,
          kind: ClassifierKind.MIXIN,
          label: getEmbeddedLabel('Review: legal'),
          description: undefined
        })
      })
    ])
    expect(result.structuredContent).toMatchObject({
      name: 'Review: legal',
      parentId: TYPE_ID,
      id: transaction.txes[0].objectId,
      created: true
    })
  })

  it('returns an existing active sibling tag without a write', async () => {
    const ws = fixture()
    const findOne = ws.findOne.getMockImplementation()
    ws.findOne.mockImplementation(async (clazz, query) =>
      clazz === card.class.Tag ? { _id: 'existing-tag' } : await findOne?.(clazz, query)
    )
    const result = await ws.call(CREATE_TAG_TOOL, { parentId: TYPE_ID, name: 'Review' })
    expect(result.structuredContent).toMatchObject({ id: 'existing-tag', name: 'Review', created: false })
    expect(ws.findOne).toHaveBeenCalledWith(
      card.class.Tag,
      expect.objectContaining({
        extends: TYPE_ID,
        label: { $in: [getEmbeddedLabel('Review'), 'Review'] },
        removed: { $ne: true }
      }),
      undefined
    )
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it('rejects tag creation by workspace members without a maintainer role', async () => {
    const ws = fixture(AccountRole.User)
    const result = await ws.call(CREATE_TAG_TOOL, { parentId: TYPE_ID, name: 'Review' })
    expect(JSON.stringify(result)).toContain('card_type_edit_forbidden')
    expect(ws.tx).not.toHaveBeenCalled()
  })
})

describe('MCP card tag hierarchy editing', () => {
  const preparation: Partial<Tag> = {
    _id: 'preparation' as Ref<Tag>,
    _class: card.class.Tag,
    extends: TYPE_ID
  }
  const execution: Partial<Tag> = { _id: 'execution' as Ref<Tag>, _class: card.class.Tag, extends: TYPE_ID }
  const verification: Partial<Tag> = { _id: 'verification' as Ref<Tag>, _class: card.class.Tag, extends: execution._id }

  function tagFixture (assigned = false): ReturnType<typeof fixture> {
    const ws = fixture()
    const docs = [preparation, execution, verification]
    ws.findAll.mockResolvedValue(docs)
    const findOne = ws.findOne.getMockImplementation()
    ws.findOne.mockImplementation(async (clazz, query) => {
      if (clazz === card.class.Card && assigned && verification._id !== undefined && verification._id in query) {
        return { _id: 'assigned-card' }
      }
      return docs.find(({ _id }) => _id === query._id) ?? (await findOne?.(clazz, query))
    })
    return ws
  }

  it('moves a tag beneath another tag and guards its descendants and existing assignments', async () => {
    const ws = tagFixture()
    const result = await ws.call(SET_TAG_PARENT_TOOL, { tagId: execution._id, parentId: preparation._id })
    expect(result.structuredContent).toMatchObject({ id: execution._id, parentId: preparation._id })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.scope).toBe(TYPE_ID)
    expect(transaction.notMatch).toContainEqual({ _class: card.class.Card, query: { verification: { $exists: true } } })
    expect(transaction.txes).toEqual([
      expect.objectContaining({ objectId: execution._id, operations: { extends: preparation._id } })
    ])
  })

  it('rejects cycles and blocks moving a tag with an assigned descendant', async () => {
    const ws = tagFixture(true)
    const cycle = await ws.call(SET_TAG_PARENT_TOOL, { tagId: execution._id, parentId: verification._id })
    expect(JSON.stringify(cycle.content)).toContain('invalid_tag_parent')
    const assigned = await ws.call(SET_TAG_PARENT_TOOL, { tagId: execution._id, parentId: preparation._id })
    expect(JSON.stringify(assigned.content)).toContain('card_type_tag_in_use')
    expect(ws.tx).not.toHaveBeenCalled()
  })
})
