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

import card, { type MasterTag } from '@hcengineering/card'
import core, {
  AccountRole,
  ClassifierKind,
  DOMAIN_MODEL,
  TxOperations,
  type Client,
  type Hierarchy,
  type Ref,
  type TxApplyIf
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerCardTypeRelationTool } from '../tools/card/type-relations'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const CLASS_A = 'purchase' as Ref<MasterTag>
const CLASS_B = 'delivery' as Ref<MasterTag>
const INPUT = { workspace: 'workspace', classA: CLASS_A, classB: CLASS_B, nameA: 'Purchase', nameB: 'Deliveries' }

function fixture (
  role = AccountRole.Maintainer,
  removed = false
): {
  call: (input?: Record<string, unknown>) => Promise<CallToolResult>
  findAssociation: jest.Mock
  findOne: jest.Mock
  getConnection: jest.Mock
  tx: jest.Mock
} {
  const typeA: Partial<MasterTag> = { _id: CLASS_A, _class: card.class.MasterTag, space: core.space.Model }
  const typeB: Partial<MasterTag> = { ...typeA, _id: CLASS_B, removed }
  const findAssociation = jest.fn().mockResolvedValue(undefined)
  const findOne = jest.fn(async (clazz: string, query: { _id?: string }) => {
    if (clazz === core.class.Class) return [typeA, typeB].find((type) => type._id === query._id)
    if (clazz === core.class.Association) return await findAssociation(query)
    return undefined
  })
  const tx = jest.fn().mockResolvedValue({ success: true, serverTime: 0 })
  const hierarchy: Partial<Hierarchy> = {
    isDerived: (id, parent) => (id === CLASS_A || id === CLASS_B) && parent === card.class.Card,
    findDomain: () => DOMAIN_MODEL
  }
  const transport: Partial<Client> = {
    tx,
    findOne: findOne as Client['findOne'],
    getHierarchy: () => hierarchy as Hierarchy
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
  registerCardTypeRelationTool(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  const invoke = registerTool.mock.calls[0][2] as (args: Record<string, unknown>) => Promise<CallToolResult>
  return {
    call: async (input = {}) => await invoke({ ...INPUT, ...input }),
    findAssociation,
    findOne,
    getConnection,
    tx
  }
}

describe('MCP card type relations', () => {
  it('creates a native association in model space with two checked endpoints', async () => {
    const ws = fixture()
    const result = await ws.call({ type: '1:N', nameA: ' Purchase ', description: 'Incoming deliveries' })
    expect(ws.getConnection).toHaveBeenCalledWith('test-token', 'workspace', 'workspace', true)
    expect(ws.tx).toHaveBeenCalledTimes(1)
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.match).toEqual(
      [CLASS_A, CLASS_B].map((_id) => ({
        _class: card.class.MasterTag,
        query: { _id, space: core.space.Model, removed: { $ne: true } }
      }))
    )
    expect(transaction.txes).toEqual([
      expect.objectContaining({
        objectClass: core.class.Association,
        objectSpace: core.space.Model,
        attributes: {
          classA: CLASS_A,
          classB: CLASS_B,
          nameA: 'Purchase',
          nameB: 'Deliveries',
          type: '1:N',
          label: core.string.Relation,
          extends: core.class.Relation,
          kind: ClassifierKind.CLASS,
          automationOnly: false,
          description: getEmbeddedLabel('Incoming deliveries')
        }
      })
    ])
    expect(result.structuredContent).toMatchObject({
      ...INPUT,
      type: '1:N',
      id: transaction.txes[0].objectId,
      created: true
    })
  })

  it('reuses an identical association on repeat calls', async () => {
    const ws = fixture()
    ws.findAssociation.mockResolvedValue({ _id: 'existing-association' })
    expect((await ws.call()).structuredContent).toMatchObject({
      type: 'N:N',
      id: 'existing-association',
      created: false
    })
    expect(ws.tx).not.toHaveBeenCalled()
  })

  it('returns the competing association when an identical creation wins the conditional write', async () => {
    const ws = fixture()
    ws.findAssociation.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ _id: 'existing-association' })
    ws.tx.mockResolvedValueOnce({ success: false, serverTime: 0 })
    expect((await ws.call()).structuredContent).toMatchObject({ id: 'existing-association', created: false })
    const transaction: TxApplyIf = ws.tx.mock.calls[0][0]
    expect(transaction.notMatch).toEqual([
      { _class: core.class.Association, query: ws.findAssociation.mock.calls[0][0] }
    ])
  })

  it.each([
    [AccountRole.User, false, 'card_type_edit_forbidden'],
    [AccountRole.Maintainer, true, 'invalid_relation_endpoints']
  ])('rejects a relation without the required role or active endpoints (%s, %s)', async (role, removed, code) => {
    const ws = fixture(role, removed)
    expect(JSON.stringify(await ws.call())).toContain(code)
    expect(ws.findAssociation).not.toHaveBeenCalled()
    expect(ws.tx).not.toHaveBeenCalled()
  })
})
