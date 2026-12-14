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
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, { TxFactory } from '@hcengineering/core'
import type { Class, Doc, DocumentQuery, FindResult, Hierarchy, Ref, TxUpdateDoc } from '@hcengineering/core'
import { toFindResult } from '@hcengineering/core'
import process from '@hcengineering/process'
import type { Execution, ProcessToDo } from '@hcengineering/process'
import type { TriggerControl } from '@hcengineering/server-core'
import type { ProcessMessage } from '@hcengineering/server-process'
import time from '@hcengineering/time'
import { OnProcessToDoClose } from '../index'

const factory = new TxFactory(core.account.System)

function fixture (stored?: Record<string, unknown>): { control: TriggerControl, todo: ProcessToDo, send: jest.Mock } {
  const data: Partial<ProcessToDo> = {
    _id: 'todo' as Ref<ProcessToDo>,
    _class: process.class.ProcessToDo,
    space: time.space.ToDos,
    execution: 'execution' as Ref<Execution>,
    doneOn: 1,
    input: stored
  }
  const todo = data as ProcessToDo
  const send = jest.fn(async () => {})
  const hierarchy: Partial<Hierarchy> = { isDerived: (child, parent) => child === parent }
  async function findAll (
    _ctx: unknown,
    _class: Ref<Class<Doc>>,
    _query: DocumentQuery<Doc>
  ): Promise<FindResult<Doc>> {
    return toFindResult<Doc>([todo])
  }
  const ctx: Partial<TriggerControl['ctx']> = { newChild: () => ctx as TriggerControl['ctx'], error: jest.fn() }
  const queue: Partial<NonNullable<TriggerControl['queue']>> = {
    getProducer: jest.fn(() => ({ send })) as unknown as NonNullable<TriggerControl['queue']>['getProducer']
  }
  const workspace: Partial<TriggerControl['workspace']> = { uuid: 'workspace' as TriggerControl['workspace']['uuid'] }
  const control: Partial<TriggerControl> = {
    ctx: ctx as TriggerControl['ctx'],
    txFactory: new TxFactory(core.account.System, true),
    hierarchy: hierarchy as Hierarchy,
    findAll: findAll as TriggerControl['findAll'],
    queue: queue as NonNullable<TriggerControl['queue']>,
    workspace: workspace as TriggerControl['workspace']
  }
  return { control: control as TriggerControl, todo, send }
}

function sent (send: jest.Mock): ProcessMessage {
  return send.mock.calls[0][2][0]
}

describe('task input in the completion trigger', () => {
  it('passes the input of the completion with the event and removes it from the task', async () => {
    const input = { result: 'value' }
    const { control, todo, send } = fixture(input)
    const txes = await OnProcessToDoClose(
      [factory.createTxUpdateDoc(todo._class, todo.space, todo._id, { doneOn: 1, input })],
      control
    )
    expect(sent(send).context.todoInput).toEqual(input)
    expect(sent(send).context.todo).toEqual(expect.objectContaining({ _id: todo._id }))
    expect(sent(send).context.todo).not.toHaveProperty('input')
    expect(txes).toHaveLength(1)
    const cleanup = txes[0] as TxUpdateDoc<ProcessToDo>
    expect(cleanup).toMatchObject({ objectId: todo._id, operations: { $unset: { input: true } } })
    // The cleanup is not a completion.
    await expect(OnProcessToDoClose(txes, control)).resolves.toEqual([])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('does not reuse input left by an earlier completion', async () => {
    const { control, todo, send } = fixture({ result: 'stale' })
    const txes = await OnProcessToDoClose(
      [factory.createTxUpdateDoc(todo._class, todo.space, todo._id, { doneOn: 2 })],
      control
    )
    expect(sent(send).context).not.toHaveProperty('todoInput')
    expect(sent(send).context.todo).not.toHaveProperty('input')
    expect(txes).toHaveLength(1)
  })

  it('leaves a completion without input as is', async () => {
    const { control, todo, send } = fixture()
    const txes = await OnProcessToDoClose(
      [factory.createTxUpdateDoc(todo._class, todo.space, todo._id, { doneOn: 1 })],
      control
    )
    expect(txes).toEqual([])
    expect(sent(send).context.todo).toBe(todo)
    expect(sent(send).context).not.toHaveProperty('todoInput')
  })
})
