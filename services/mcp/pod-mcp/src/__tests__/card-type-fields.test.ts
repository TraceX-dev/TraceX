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
import core, { AccountRole, Hierarchy, TxOperations, type Client, type Ref, type TxApplyIf } from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerCardTypeTools } from '../tools/card/type-fields'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const TYPE_ID = 'custom-card-type' as Ref<MasterTag>
const FIELD_KEY = 'existingField'
const ADD_TOOL = 'card_type_add_field'
const RENAME_TOOL = 'card_type_rename_field'

function fixture (
  role: AccountRole = AccountRole.Maintainer,
  fieldOwnerId: string = TYPE_ID
): {
  call: (name: string, input: Record<string, unknown>) => Promise<CallToolResult>
  getConnection: jest.Mock
  findOne: jest.Mock
  tx: jest.Mock
} {
  const tx = jest.fn().mockResolvedValue({ success: true, serverTime: 0 })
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
        label: getEmbeddedLabel('Original label')
      }
    }
    return undefined
  })
  const hierarchy = new Hierarchy()
  const transport: Partial<Client> = { tx, findOne: findOne as Client['findOne'], getHierarchy: () => hierarchy }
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
  registerCardTypeTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  return {
    call: async (name, input) => {
      const invoke = registerTool.mock.calls.find(([id]) => id === name)?.[2] as (
        args: Record<string, unknown>
      ) => Promise<CallToolResult>
      return await invoke({ workspace: 'workspace', typeId: TYPE_ID, ...input })
    },
    getConnection,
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

  it('rejects a rename through an inheriting type', async () => {
    const ws = fixture(AccountRole.Maintainer, 'parent-type')
    const result = await ws.call(RENAME_TOOL, { key: FIELD_KEY, label: 'Renamed' })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('card_type_field_not_found') })
    ])
    expect(ws.tx).not.toHaveBeenCalled()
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
