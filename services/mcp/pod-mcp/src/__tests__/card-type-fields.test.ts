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
import core, {
  AccountRole,
  ClassifierKind,
  Hierarchy,
  TxOperations,
  type AnyAttribute,
  type Client,
  type Ref,
  type TxApplyIf
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerCardEnumTools } from '../tools/card/enums'
import { registerCardTypeTools } from '../tools/card/type-fields'
import { registerCardTypeTagTool } from '../tools/card/type-tags'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const TYPE_ID = 'custom-card-type' as Ref<MasterTag>
const FIELD_KEY = 'existingField'
const ADD_TOOL = 'card_type_add_field'
const RENAME_TOOL = 'card_type_rename_field'
const SET_VISIBILITY_TOOL = 'card_type_set_field_visibility'
const CREATE_TAG_TOOL = 'card_type_create_tag'
const CREATE_ENUM_TOOL = 'card_create_enum'
const LIST_ENUMS_TOOL = 'card_list_enums'

function fixture (
  role: AccountRole = AccountRole.Maintainer,
  fieldOwnerId: string = TYPE_ID,
  visibility: Pick<AnyAttribute, 'showInForm' | 'showInCreate'> = {}
): {
  call: (name: string, input: Record<string, unknown>) => Promise<CallToolResult>
  getConnection: jest.Mock
  findAll: jest.Mock
  findOne: jest.Mock
  tx: jest.Mock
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
        ...visibility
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
  const connection: Partial<WorkspaceConnection> = {
    role,
    client: new TxOperations(transport as Client, core.account.System)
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
  registerCardTypeTagTool(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  return {
    call: async (name, input) => {
      const invoke = registerTool.mock.calls.find(([id]) => id === name)?.[2] as (
        args: Record<string, unknown>
      ) => Promise<CallToolResult>
      return await invoke({ workspace: 'workspace', typeId: TYPE_ID, ...input })
    },
    getConnection,
    findAll,
    findOne,
    tx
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
