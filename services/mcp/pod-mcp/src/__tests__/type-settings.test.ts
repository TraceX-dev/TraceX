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
import chunter from '@hcengineering/chunter'
import core, {
  AccountRole,
  type AnyAttribute,
  type ApplyOperations,
  type Class,
  type Doc,
  type Hierarchy,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import process, { type Process } from '@hcengineering/process'
import view, { type Viewlet } from '@hcengineering/view'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerCardTypeSettingsTools } from '../tools/card/type-settings'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const typeId = 'type' as Ref<MasterTag>
const owner: Pick<MasterTag, '_id' | '_class' | 'space'> = {
  _id: typeId,
  _class: card.class.MasterTag,
  space: core.space.Model
}

function fixture (role = AccountRole.Maintainer): {
  call: (name: string, args: Record<string, unknown>) => Promise<CallToolResult>
  findAll: jest.Mock
  findOne: jest.Mock
  update: jest.Mock
  createDoc: jest.Mock
  commit: jest.Mock
} {
  const findAll = jest.fn()
  const findOne = jest.fn(async (cls: Ref<Class<Doc>>) => (cls === core.class.Class ? owner : undefined))
  const update = jest.fn()
  const createDoc = jest.fn().mockResolvedValue('discussion')
  const commit = jest.fn().mockResolvedValue({ result: true })
  const batch: Partial<ApplyOperations> = {
    update,
    createDoc,
    commit,
    match: jest.fn().mockReturnThis(),
    notMatch: jest.fn().mockReturnThis()
  }
  const priority: Partial<AnyAttribute> = { type: { _class: core.class.TypeString, label: core.string.Name } }
  const hierarchy: Partial<Hierarchy> = {
    findAttribute: jest.fn((_owner, name) => (name === 'priority' ? (priority as AnyAttribute) : undefined)),
    isDerived: jest.fn((cls, parent) => cls === parent)
  }
  const client: Partial<TxOperations> = {
    findAll,
    findOne: findOne as TxOperations['findOne'],
    apply: jest.fn(() => batch as ApplyOperations),
    getHierarchy: () => hierarchy as Hierarchy
  }
  const connection: Partial<WorkspaceConnection> = { client: client as TxOperations, role }
  const manager: Partial<WorkspaceManager> = { getConnection: jest.fn().mockResolvedValue(connection) }
  const extra: Partial<TraceXAuthInfo['extra']> = { accountToken: 'account', workspaceId: 'workspace' }
  const auth: Partial<TraceXAuthInfo> = { extra: extra as TraceXAuthInfo['extra'] }
  const registerTool = jest.fn()
  const server: Partial<McpServer> = { registerTool }
  registerCardTypeSettingsTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  const call = async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
    const handler = registerTool.mock.calls.find(([id]) => id === name)?.[2] as (
      args: Record<string, unknown>
    ) => Promise<CallToolResult>
    return await handler({ workspace: 'workspace', ...args })
  }
  return { call, findAll, findOne, update, createDoc, commit }
}

it('renames the local Marketplace process document with only a name update', async () => {
  const ws = fixture()
  const current: Partial<Process> = {
    _id: 'local-process' as Ref<Process>,
    _class: process.class.Process,
    space: core.space.Model,
    masterTag: typeId,
    name: 'Original',
    modifiedOn: 10
  }
  const imported = { ...current, definitionPackageInstallation: { id: 'installed', member: 'original' } }
  ws.findOne.mockResolvedValue(imported)
  const args = { processId: current._id, name: ' Local name ' }
  expect((await ws.call('process_rename', args)).structuredContent).toMatchObject({ name: 'Local name', typeId })
  expect(ws.update).toHaveBeenCalledWith(imported, { name: 'Local name' })
  ws.commit.mockResolvedValue({ result: false })
  expect(JSON.stringify(await ws.call('process_rename', args))).toContain('process_changed')
})

it('edits an ordered view while distinguishing repeated keys and preserving layout and retained presenters', async () => {
  const ws = fixture()
  const title = { key: '', sortingKey: 'title' }
  const spacer = { key: '', displayProps: { grow: true } }
  const tags = { key: '', displayProps: { optional: true } }
  const current: Viewlet = {
    _id: 'list' as Ref<Viewlet>,
    _class: view.class.Viewlet,
    space: core.space.Model,
    attachTo: typeId,
    descriptor: view.viewlet.List,
    modifiedBy: core.account.System,
    modifiedOn: 10,
    config: [title, spacer, tags, 'modifiedOn', 'content'],
    configOptions: { hiddenKeys: ['content'] }
  }
  const config = [tags, spacer, 'priority', title, 'content']
  ws.findAll.mockResolvedValue([current])
  expect((await ws.call('card_type_list_views', { typeId })).structuredContent).toMatchObject({
    views: [
      {
        viewId: current._id,
        modifiedOn: 10,
        fields: [{ index: 0, key: '', editable: true }, { editable: false }, {}, {}, { editable: false }]
      }
    ]
  })
  const updated: Viewlet = { ...current, config, modifiedOn: 20 }
  ws.findOne.mockResolvedValueOnce(current).mockResolvedValueOnce(owner).mockResolvedValueOnce(updated)
  const args = { viewId: current._id, expectedModifiedOn: 10, fields: [2, 'priority', 0] }
  expect((await ws.call('card_type_set_view_fields', args)).structuredContent).toMatchObject({ modifiedOn: 20 })
  expect(ws.update).toHaveBeenCalledWith(current, { config })
  ws.findOne.mockResolvedValueOnce(updated).mockResolvedValueOnce(owner)
  expect(JSON.stringify(await ws.call('card_type_set_view_fields', args))).toContain('view_changed')
  expect(ws.update).toHaveBeenCalledTimes(1)
})

it('adds a default discussion once and restricts writes to maintainers', async () => {
  const args = { typeId, name: '  Review  ' }
  const ws = fixture()
  expect((await ws.call('card_type_add_default_discussion', args)).structuredContent).toMatchObject({
    discussionId: 'discussion',
    name: 'Review',
    visibility: 'participants',
    created: true
  })
  expect(ws.createDoc).toHaveBeenCalledWith(chunter.class.DefaultDiscussion, core.space.Model, {
    ofClass: typeId,
    name: 'Review',
    visibility: 'participants'
  })
  ws.findOne.mockResolvedValueOnce(owner).mockResolvedValueOnce({ _id: 'discussion', visibility: 'participants' })
  expect((await ws.call('card_type_add_default_discussion', args)).structuredContent).toMatchObject({ created: false })
  expect(ws.createDoc).toHaveBeenCalledTimes(1)
  const unauthorized = fixture(AccountRole.User)
  expect(JSON.stringify(await unauthorized.call('card_type_add_default_discussion', args))).toContain(
    'card_type_edit_forbidden'
  )
  expect(unauthorized.findOne).not.toHaveBeenCalled()
})
