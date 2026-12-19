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
  toFindResult,
  type AnyAttribute,
  type ApplyOperations,
  type Doc,
  type Enum,
  type EnumOf,
  type Hierarchy,
  type ModelDb,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import process, {
  createContext,
  type ContextId,
  type Process,
  type State,
  type Step,
  type StepId,
  type Transition
} from '@hcengineering/process'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { PROCESS_EDIT_ACTIONS_TOOL, registerProcessActionTools } from '../tools/process/actions'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const typeId = 'change-type' as Ref<MasterTag>
const processId = 'installed-process' as Ref<Process>
const transitionId = 'local-transition' as Ref<Transition>
const actionId = 'add-tag' as StepId
const status = 'Impact & Regulatory Assessment'

function fixture (role = AccountRole.Maintainer): {
  call: (edits: Array<Record<string, unknown>>, overrides?: Record<string, unknown>) => Promise<CallToolResult>
  transition: Transition
  otherTransitions: Transition[]
  getConnection: jest.Mock
  findOne: jest.Mock
  apply: jest.Mock
  match: jest.Mock
  update: jest.Mock
  commit: jest.Mock
} {
  const owner: Partial<MasterTag> = { _id: typeId, _class: card.class.MasterTag, space: core.space.Model }
  const definition: Partial<Process> = { _id: processId, space: core.space.Model, modifiedOn: 2, masterTag: typeId }
  const transition: Transition = {
    _id: transitionId,
    _class: process.class.Transition,
    space: core.space.Model,
    modifiedOn: 10,
    modifiedBy: core.account.System,
    process: processId,
    from: null,
    to: 'done' as Ref<State>,
    trigger: process.trigger.OnExecutionStart,
    triggerParams: {},
    rank: '',
    actions: [{ _id: actionId, methodId: process.method.AddTag, params: { _id: 'assessment-tag' }, context: null }]
  }
  const otherTransitions: Transition[] = []
  const statusEnum: Partial<Enum> = { _id: 'status-enum' as Ref<Enum>, enumValues: [status] }
  const fieldType: EnumOf = { _class: core.class.EnumOf, of: statusEnum._id as Ref<Enum>, label: core.string.Name }
  const attribute: Partial<AnyAttribute> = { type: fieldType }
  const hierarchy: Partial<Hierarchy> = {
    isDerived: (actual, expected) => actual === expected,
    findAttribute: (_class, key) => (key === 'stored_status' ? (attribute as AnyAttribute) : undefined)
  }
  const methods: Array<[string, string[]]> = [
    [process.method.UpdateCard, []],
    [process.method.LockSection, ['_id']],
    [process.method.AddTag, ['_id']]
  ]
  const documents = new Map<string, unknown>([
    ...methods.map(([id, requiredParams]): [string, unknown] => [
      id,
      { _id: id, _class: process.class.Method, requiredParams }
    ]),
    [process.trigger.OnExecutionStart, { _id: process.trigger.OnExecutionStart, _class: process.class.Trigger }]
  ])
  const model: Partial<ModelDb> = { findObject: jest.fn((id) => documents.get(id)) as ModelDb['findObject'] }
  let nextActions: Step<Doc>[]
  let stored = transition
  const update = jest.fn(async (_doc: Transition, values: Pick<Transition, 'actions'>) => {
    nextActions = values.actions
    return {}
  })
  const commit = jest.fn(async () => {
    stored = { ...transition, modifiedOn: 20, actions: nextActions }
    return { result: true, time: 0, serverTime: 0 }
  })
  const match = jest.fn()
  const batch: Partial<ApplyOperations> = {
    update: update as ApplyOperations['update'],
    match,
    notMatch: jest.fn(),
    commit
  }
  const findOne = jest.fn(async (clazz: string) => {
    if (clazz === process.class.Process) return definition
    if (clazz === process.class.Transition) return stored
    if (clazz === core.class.Enum) return statusEnum
    if (clazz === core.class.Class) return owner
    return undefined
  })
  const apply = jest.fn(() => batch as ApplyOperations)
  const client: Partial<TxOperations> = {
    getHierarchy: () => hierarchy as Hierarchy,
    getModel: () => model as ModelDb,
    findOne: findOne as TxOperations['findOne'],
    findAll: jest.fn(async () => toFindResult([stored, ...otherTransitions])) as TxOperations['findAll'],
    apply
  }
  const connection: Partial<WorkspaceConnection> = { role, client: client as TxOperations }
  const getConnection = jest.fn().mockResolvedValue(connection)
  const manager: Partial<WorkspaceManager> = { getConnection }
  const extra: Partial<TraceXAuthInfo['extra']> = { accountToken: 'account', workspaceId: 'workspace' }
  const auth: Partial<TraceXAuthInfo> = { extra: extra as TraceXAuthInfo['extra'] }
  const registerTool = jest.fn()
  const server: Partial<McpServer> = { registerTool }
  registerProcessActionTools(server as McpServer, auth as TraceXAuthInfo, manager as WorkspaceManager)
  const call = async (
    edits: Array<Record<string, unknown>>,
    overrides?: Record<string, unknown>
  ): Promise<CallToolResult> => {
    const invoke = registerTool.mock.calls.find(([name]) => name === PROCESS_EDIT_ACTIONS_TOOL)?.[2] as (
      input: Record<string, unknown>
    ) => Promise<CallToolResult>
    return await invoke({
      workspace: 'workspace',
      processId,
      transitionId,
      expectedModifiedOn: 10,
      edits,
      ...overrides
    })
  }
  return { call, transition, otherTransitions, getConnection, findOne, apply, match, update, commit }
}

it('inserts Update card and Lock section before the existing Add tag in one update', async () => {
  const ws = fixture()
  const result = await ws.call([
    { operation: 'insert', methodId: 'UpdateCard', params: { stored_status: status }, beforeActionId: actionId },
    { operation: 'insert', methodId: process.method.LockSection, params: { _id: typeId }, beforeActionId: actionId }
  ])
  expect(result.structuredContent).toMatchObject({
    processId,
    transitionId,
    modifiedOn: 20,
    actions: [
      {
        _id: expect.any(String),
        methodId: process.method.UpdateCard,
        params: { stored_status: status },
        context: null
      },
      { _id: expect.any(String), methodId: process.method.LockSection, params: { _id: typeId }, context: null },
      ws.transition.actions[0]
    ]
  })
  expect(ws.getConnection).toHaveBeenCalledWith('account', 'workspace', 'workspace', true)
  expect(ws.match).toHaveBeenCalledWith(process.class.Transition, {
    _id: transitionId,
    process: processId,
    space: core.space.Model,
    modifiedOn: 10
  })
  expect(ws.update).toHaveBeenCalledTimes(1)
  expect(ws.update.mock.calls[0][0]).toBe(ws.transition)
  expect(Object.keys(ws.update.mock.calls[0][1])).toEqual(['actions'])
  expect(ws.commit).toHaveBeenCalledTimes(1)
})

it('rejects stale or conflicting transitions and validates Select options before staging writes', async () => {
  const ws = fixture()
  const edits = [{ operation: 'insert', methodId: 'UpdateCard', params: { stored_status: 'Unknown choice' } }]
  expect(JSON.stringify(await ws.call(edits, { expectedModifiedOn: 9 }))).toContain('transition_changed')
  expect(JSON.stringify(await ws.call(edits))).toContain('invalid_action_field_value')
  expect(ws.apply).not.toHaveBeenCalled()
  ws.commit.mockResolvedValue({ result: false })
  expect(JSON.stringify(await ws.call([{ operation: 'remove', actionId }]))).toContain('transition_changed')
})

it('preserves existing action identities on update and blocks removal of a referenced output', async () => {
  const ws = fixture()
  const output = 'published-output' as ContextId
  const step = ws.transition.actions[0]
  step.context = { _id: output }
  const consumer: Transition = {
    ...ws.transition,
    _id: 'consumer' as Ref<Transition>,
    actions: [],
    triggerParams: { _id: createContext({ type: 'context', key: '', id: output }) }
  }
  ws.otherTransitions.push(consumer)
  expect(JSON.stringify(await ws.call([{ operation: 'remove', actionId }]))).toContain('action_output_in_use')
  expect(ws.apply).not.toHaveBeenCalled()
  const result = await ws.call([{ operation: 'update', actionId, params: { _id: 'another-tag' } }])
  expect(result.structuredContent).toMatchObject({
    actions: [
      {
        _id: actionId,
        context: { _id: output },
        methodId: process.method.AddTag,
        params: { _id: 'another-tag' }
      }
    ]
  })
})

it('requires a maintainer role before loading the process', async () => {
  const ws = fixture(AccountRole.User)
  expect(JSON.stringify(await ws.call([{ operation: 'remove', actionId }]))).toContain('card_type_edit_forbidden')
  expect(ws.findOne).not.toHaveBeenCalled()
})
