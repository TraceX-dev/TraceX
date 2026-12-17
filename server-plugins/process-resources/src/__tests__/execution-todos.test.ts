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
  type Class,
  type Doc,
  type DocumentQuery,
  type FindResult,
  findProperty,
  type Hierarchy,
  type Ref,
  toFindResult,
  type TxCUD,
  TxFactory
} from '@hcengineering/core'
import process, { type Execution, ExecutionStatus, type ProcessToDo } from '@hcengineering/process'
import type { TriggerControl } from '@hcengineering/server-core'
import time, { type ToDo, type WorkSlot } from '@hcengineering/time'
import { OnExecutionStatusChange, OnProcessToDoClose } from '../index'

const EXECUTION_ID = 'execution' as Ref<Execution>
const OTHER_EXECUTION_ID = 'other-execution' as Ref<Execution>
const SCHEDULED_TASK_ID = 'scheduled' as Ref<ProcessToDo>
const PENDING_TASK_ID = 'pending' as Ref<ProcessToDo>
const CLOSED_TASK_ID = 'completed' as Ref<ProcessToDo>
const END_TIME = 200
const factory = new TxFactory(core.account.System)

function fixture (status: ExecutionStatus, autoClosed = false): TriggerControl {
  const execution: Partial<Execution> = {
    _id: EXECUTION_ID,
    _class: process.class.Execution,
    status
  }
  const pending: Partial<ProcessToDo> = {
    _id: PENDING_TASK_ID,
    _class: process.class.ProcessToDo,
    space: time.space.ToDos,
    execution: EXECUTION_ID,
    doneOn: autoClosed ? END_TIME : null,
    closedByExecution: autoClosed
  }
  const scheduled: Partial<ProcessToDo> = {
    ...pending,
    _id: SCHEDULED_TASK_ID,
    _class: process.class.ApproveRequest
  }
  const completed: Partial<ProcessToDo> = {
    ...pending,
    _id: CLOSED_TASK_ID,
    doneOn: 100,
    closedByExecution: false
  }
  const otherExecutionTask: Partial<ProcessToDo> = {
    ...pending,
    _id: 'other-task' as Ref<ProcessToDo>,
    execution: OTHER_EXECUTION_ID
  }
  const standalone: Partial<ToDo> = {
    ...pending,
    _id: 'standalone' as Ref<ToDo>,
    _class: time.class.ToDo,
    doneOn: null
  }
  const workslot: Partial<WorkSlot> = {
    _id: 'workslot' as Ref<WorkSlot>,
    _class: time.class.WorkSlot,
    attachedTo: SCHEDULED_TASK_ID
  }
  const docs: Array<Partial<Doc>> = [execution, pending, scheduled, completed, otherExecutionTask, standalone, workslot]

  function isDerived (child: Ref<Class<Doc>>, parent: Ref<Class<Doc>>): boolean {
    return child === parent || (child === process.class.ApproveRequest && parent === process.class.ProcessToDo)
  }
  const hierarchy: Partial<Hierarchy> = { isDerived }
  async function findAll (_ctx: unknown, cls: Ref<Class<Doc>>, query: DocumentQuery<Doc>): Promise<FindResult<Doc>> {
    const candidates = docs.filter((doc) => doc._class !== undefined && isDerived(doc._class, cls)) as Doc[]
    const matches = Object.entries(query).reduce((result, [key, value]) => findProperty(result, key, value), candidates)
    return toFindResult(matches)
  }
  const control: Partial<TriggerControl> = {
    txFactory: new TxFactory(core.account.System, true),
    hierarchy: hierarchy as Hierarchy,
    findAll: findAll as TriggerControl['findAll']
  }
  return control as TriggerControl
}

function statusUpdate (status: ExecutionStatus): TxCUD<Execution> {
  return factory.createTxUpdateDoc(
    process.class.Execution,
    core.space.Workspace,
    EXECUTION_ID,
    { status },
    undefined,
    END_TIME
  )
}

it('removes pending tasks without slots and closes scheduled requests when an execution ends', async () => {
  const control = fixture(ExecutionStatus.Done)
  const txes = await OnExecutionStatusChange([statusUpdate(ExecutionStatus.Done)], control)
  expect(txes).toEqual([
    expect.objectContaining({ _class: core.class.TxRemoveDoc, objectId: PENDING_TASK_ID }),
    expect.objectContaining({
      _class: core.class.TxUpdateDoc,
      objectId: SCHEDULED_TASK_ID,
      operations: { doneOn: END_TIME, closedByExecution: true }
    })
  ])
  await expect(OnProcessToDoClose(txes, control)).resolves.toEqual([])
})

it('closes pending process tasks on cancellation and reopens only automatically closed tasks on resumption', async () => {
  const cancelled = await OnExecutionStatusChange(
    [statusUpdate(ExecutionStatus.Cancelled)],
    fixture(ExecutionStatus.Cancelled)
  )
  expect(cancelled).toEqual(
    [PENDING_TASK_ID, SCHEDULED_TASK_ID].map((objectId) =>
      expect.objectContaining({
        _class: core.class.TxUpdateDoc,
        objectId,
        operations: { doneOn: END_TIME, closedByExecution: true }
      })
    )
  )

  const resumed = await OnExecutionStatusChange(
    [statusUpdate(ExecutionStatus.Active)],
    fixture(ExecutionStatus.Active, true)
  )
  expect(resumed).toEqual(
    [PENDING_TASK_ID, SCHEDULED_TASK_ID].map((objectId) =>
      expect.objectContaining({
        _class: core.class.TxUpdateDoc,
        objectId,
        operations: { doneOn: null, closedByExecution: false }
      })
    )
  )
})

it('ignores a terminal status update once the execution has resumed', async () => {
  await expect(
    OnExecutionStatusChange([statusUpdate(ExecutionStatus.Done)], fixture(ExecutionStatus.Active))
  ).resolves.toEqual([])
})
