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

import core, {
  TxFactory,
  type Class,
  type Doc,
  type DocumentQuery,
  type ModelDb,
  type PersonId,
  type Ref,
  type Space,
  type Tx,
  type TxCUD
} from '@hcengineering/core'
import process, {
  createContext,
  type ContextId,
  type Execution,
  type ExecutionContext,
  type ProcessToDo,
  type SelectedExecutionContext,
  type SelectedUserRequest,
  type State,
  type Transition,
  type Trigger
} from '@hcengineering/process'
import type { GuestTxDecision, GuestTxValidatorControl } from '@hcengineering/server-core'
import { ValidateGuestTx } from '../guestValidator'

const SPACE = 'space' as Ref<Space>
const PROCESS = 'process' as Execution['process']
const STATE = 'state' as Ref<State>
const factory = new TxFactory('guest' as PersonId)

function request (id: string): string {
  const context: SelectedUserRequest = {
    type: 'userRequest',
    id: id as ContextId,
    key: 'title',
    _class: core.class.Doc
  }
  return createContext(context)
}

const todo: Partial<ProcessToDo> = {
  _id: 'todo' as Ref<ProcessToDo>,
  _class: process.class.ProcessToDo,
  execution: 'execution' as Ref<Execution>,
  results: [
    { _id: 'result' as ContextId, name: 'Result', type: { _class: core.class.TypeString, label: core.string.String } }
  ]
}
const orphan: Partial<ProcessToDo> = {
  _id: 'orphan' as Ref<ProcessToDo>,
  _class: process.class.ProcessToDo,
  execution: 'missing' as Ref<Execution>
}
// Task triggers reference the context value of the step that created the task.
const executionContext: Record<string, unknown> = { todo: 'todo', 'other-todo': 'other-todo' }
const execution: Partial<Execution> = {
  _id: 'execution' as Ref<Execution>,
  _class: process.class.Execution,
  process: PROCESS,
  currentState: STATE,
  context: executionContext as ExecutionContext
}
const docs: Array<Partial<Doc>> = [todo, orphan, execution]

const NEXT = 'next' as Ref<State>
const AUTO = 'trigger:auto' as Ref<Trigger>

function transition (
  from: Ref<State>,
  trigger: Ref<Trigger>,
  input: string,
  target: string = 'todo'
): Partial<Transition> {
  const created: SelectedExecutionContext = { type: 'context', id: target as ContextId, key: '' }
  return {
    _id: input as Ref<Transition>,
    process: PROCESS,
    from,
    to: NEXT,
    trigger,
    triggerParams: { _id: createContext(created) },
    actions: [
      {
        _id: input as Transition['actions'][number]['_id'],
        context: null,
        methodId: process.method.UpdateCard,
        params: { title: request(input) }
      }
    ]
  }
}

const transitions = [
  transition(STATE, process.trigger.OnToDoClose, 'requested'),
  transition('other' as Ref<State>, process.trigger.OnToDoClose, 'later'),
  transition(STATE, process.trigger.OnEvent, 'event'),
  transition(STATE, process.trigger.OnToDoClose, 'neighbour', 'other-todo'),
  // The client follows the automatic transitions of the next state and asks for their input too.
  transition(NEXT, AUTO, 'automatic'),
  transition(NEXT, process.trigger.OnEvent, 'manual')
]

const findAll = jest.fn(async (_class: Ref<Class<Doc>>, query: DocumentQuery<Doc>) =>
  docs.filter((it) => it._class === _class && it._id === query._id)
)
const findAllSync = jest.fn((_class: Ref<Class<Doc>>, query: DocumentQuery<Transition>) => {
  const triggers = (query.trigger as { $in: Array<Ref<Trigger>> } | undefined)?.$in
  return transitions.filter(
    (it) =>
      it.process === query.process &&
      it.from === query.from &&
      it.trigger !== undefined &&
      (triggers?.includes(it.trigger) ?? true)
  )
})
const findObject = jest.fn((id: Ref<Trigger>) => {
  const trigger: Partial<Trigger> = { _id: id, auto: id === AUTO }
  return trigger
})
const modelDb: Partial<ModelDb> = {
  findAllSync: findAllSync as unknown as ModelDb['findAllSync'],
  findObject: findObject as unknown as ModelDb['findObject']
}
const warn = jest.fn()
const ctx: Partial<GuestTxValidatorControl['ctx']> = { warn }
const control: Partial<GuestTxValidatorControl> = {
  ctx: ctx as GuestTxValidatorControl['ctx'],
  findAll: findAll as unknown as GuestTxValidatorControl['findAll'],
  modelDb: modelDb as ModelDb
}

function update (operations: Record<string, unknown>, _id: string = 'todo'): Tx {
  return factory.createTxUpdateDoc(process.class.ProcessToDo, SPACE, _id as Ref<ProcessToDo>, operations)
}

async function validate (tx: Tx): Promise<GuestTxDecision> {
  return await ValidateGuestTx(tx as TxCUD<Doc>, control as GuestTxValidatorControl)
}

describe('process guest validator', () => {
  it('leaves completions without input to the generic rules', async () => {
    expect(await validate(update({ doneOn: 1 }))).toBeUndefined()
    expect(await validate(update({ doneOn: 1, approved: true, reason: '' }))).toBeUndefined()
    const remove = factory.createTxRemoveDoc(process.class.ProcessToDo, SPACE, 'todo' as Ref<ProcessToDo>)
    expect(await validate(remove)).toBeUndefined()
  })

  it('leaves the requested input to the generic rules, it never allows by itself', async () => {
    expect(await validate(update({ doneOn: 1, input: { result: 'value' } }))).toBeUndefined()
    expect(await validate(update({ doneOn: 1, input: { requested: 'value' } }))).toBeUndefined()
    expect(await validate(update({ doneOn: 1, input: { result: 'value', automatic: 'value' } }))).toBeUndefined()
  })

  it('rejects values the task and its transitions do not ask for', async () => {
    expect(await validate(update({ doneOn: 1, input: { result: 'value', other: 1 } }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, input: { later: 'value' } }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, input: { event: 'value' } }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, input: { manual: 'value' } }))).toBe('deny')
    // Requested by the same state, but for the completion of another task.
    expect(await validate(update({ doneOn: 1, input: { neighbour: 'value' } }))).toBe('deny')
    expect(warn).toHaveBeenLastCalledWith('Guest task input rejected', {
      reason: 'not-requested',
      keys: ['neighbour'],
      todo: 'todo'
    })
    expect(await validate(update({ doneOn: 1, input: { result: 1 } }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, input: 'value' }))).toBe('deny')
  })

  it('rejects input outside of a completion', async () => {
    expect(await validate(update({ input: { result: 'value' } }))).toBe('deny')
    expect(await validate(update({ doneOn: null, input: { result: 'value' } }))).toBe('deny')
  })

  it('rejects partial and operator updates of the input', async () => {
    expect(await validate(update({ doneOn: 1, 'input.result': 'value' }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, $unset: { input: true } }))).toBe('deny')
    expect(await validate(update({ doneOn: 1, $push: { 'input.result': 'value' } }))).toBe('deny')
  })

  it('rejects input of an unknown task or execution', async () => {
    expect(await validate(update({ doneOn: 1, input: {} }, 'unknown'))).toBe('deny')
    expect(await validate(update({ doneOn: 1, input: {} }, 'orphan'))).toBe('deny')
  })
})
