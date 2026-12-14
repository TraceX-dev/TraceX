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

import core, { type Class, type DocumentQuery, type ModelDb, type Ref, type Type } from '@hcengineering/core'
import process, {
  createContext,
  getToDoInputError,
  getToDoInputPlaceholders,
  getToDoInputTransitions,
  getToDoInputTypes,
  isToDoInputValid,
  splitToDoInput,
  type ContextId,
  type Execution,
  type ExecutionContext,
  type ProcessToDo,
  type SelectedExecutionContext,
  type SelectedUserRequest,
  type State,
  type Transition,
  type Trigger,
  type UserResult
} from '..'

const PROCESS = 'process' as Execution['process']
const AUTO = 'trigger:auto' as Ref<Trigger>

function request (id: string): string {
  const context: SelectedUserRequest = {
    type: 'userRequest',
    id: id as ContextId,
    key: 'title',
    _class: core.class.Doc
  }
  return createContext(context)
}

/** A reference to the context value of the step that created the tasks. */
function tasks (id: string): string {
  const context: SelectedExecutionContext = { type: 'context', id: id as ContextId, key: '' }
  return createContext(context)
}

function result (id: string, type: Ref<Class<Type<any>>>): UserResult {
  return { _id: id as ContextId, name: id, type: { _class: type, label: core.string.String } }
}

const todoData: Partial<ProcessToDo> = {
  _id: 'todo' as ProcessToDo['_id'],
  group: 'group',
  results: [
    result('text', core.class.TypeString),
    result('amount', core.class.TypeNumber),
    result('custom', 'custom:class:Type' as Ref<Class<Type<any>>>)
  ]
}
const todo = todoData as ProcessToDo

function transition (
  id: string,
  from: string,
  to: string,
  trigger: Ref<Trigger>,
  params: Record<string, unknown>,
  target?: unknown
): Transition {
  const data: Partial<Transition> = {
    _id: id as Ref<Transition>,
    process: PROCESS,
    from: from as Ref<State>,
    to: to as Ref<State>,
    trigger,
    triggerParams: target !== undefined ? { _id: target } : {},
    actions: [
      {
        _id: id as Transition['actions'][number]['_id'],
        context: null,
        methodId: 'method' as Transition['actions'][number]['methodId'],
        params
      }
    ]
  }
  return data as Transition
}

/** A transition that starts a sub-process, `key` is the context of the starting step. */
function subProcess (base: Transition, sub: string, key: string, initial?: Record<string, unknown>): Transition {
  const data: Partial<Transition> = {
    ...base,
    actions: [
      ...base.actions,
      {
        _id: key as Transition['actions'][number]['_id'],
        context: { _id: key as ContextId },
        methodId: process.method.RunSubProcess,
        params: initial !== undefined ? { _id: sub, context: initial } : { _id: sub }
      }
    ]
  }
  return data as Transition
}

function inProcess (base: Transition, id: string): Transition {
  const data: Partial<Transition> = { ...base, process: id as Execution['process'] }
  return data as Transition
}

function fixture (transitions: Transition[]): {
  model: Pick<ModelDb, 'findAllSync' | 'findObject'>
  execution: Pick<Execution, 'process' | 'currentState' | 'context'>
} {
  const findAllSync = jest.fn((_class: Ref<Class<Transition>>, query: DocumentQuery<Transition>) => {
    const triggers = (query.trigger as { $in: Array<Ref<Trigger>> } | undefined)?.$in
    return transitions.filter(
      (it) =>
        it.process === query.process &&
        (it.from ?? null) === query.from &&
        (triggers?.includes(it.trigger) ?? true)
    )
  })
  const findObject = jest.fn((id: Ref<Trigger>) => {
    const trigger: Partial<Trigger> = { _id: id, auto: id === AUTO || id === process.trigger.OnSubProcessesDone }
    return trigger
  })
  const model: Partial<ModelDb> = {
    findAllSync: findAllSync as unknown as ModelDb['findAllSync'],
    findObject: findObject as unknown as ModelDb['findObject']
  }
  const context: Record<string, unknown> = {
    single: 'todo',
    list: ['other', 'todo'],
    grouped: 'group',
    foreign: 'other'
  }
  return {
    model: model as ModelDb,
    execution: { process: PROCESS, currentState: 'state' as Ref<State>, context: context as ExecutionContext }
  }
}

function inputTransitions (transitions: Transition[]): string[] {
  const { model, execution } = fixture(transitions)
  return getToDoInputTransitions(model, execution, todo)
    .map((it) => it._id as string)
    .sort()
}

const close = process.trigger.OnToDoClose

describe('transitions of a task completion', () => {
  it('takes the task transitions of the current state bound to the task or its group', () => {
    // The parameter references the context of the step that created the task, a list of tasks or a group.
    const transitions = [
      transition('single', 'state', 'next', close, {}, tasks('single')),
      transition('list', 'state', 'next', close, {}, tasks('list')),
      transition('grouped', 'state', 'next', close, {}, tasks('grouped')),
      transition('raw', 'state', 'next', process.trigger.OnApproveRequestApproved, {}, 'group'),
      transition('foreign', 'state', 'next', close, {}, tasks('foreign')),
      transition('missing', 'state', 'next', close, {}, tasks('missing')),
      transition('unbound', 'state', 'next', close, {}),
      transition('event', 'state', 'next', process.trigger.OnEvent, {}, tasks('single')),
      transition('other-state', 'other', 'next', close, {}, tasks('single'))
    ]
    expect(inputTransitions(transitions)).toEqual(['grouped', 'list', 'raw', 'single'])
  })

  it('follows the automatic transitions of the next states', () => {
    const transitions = [
      transition('close', 'state', 'a', close, {}, tasks('single')),
      transition('auto-a', 'a', 'b', AUTO, {}),
      transition('auto-b', 'b', 'a', AUTO, {}),
      transition('manual-a', 'a', 'c', process.trigger.OnEvent, {}),
      transition('auto-c', 'c', 'd', AUTO, {}),
      transition('sub-processes', 'a', 'd', process.trigger.OnSubProcessesDone, {}),
      transition('auto-unreachable', 'e', 'a', AUTO, {})
    ]
    expect(inputTransitions(transitions)).toEqual(['auto-a', 'auto-b', 'close'])
  })

  it('follows the sub-processes started by the transitions', () => {
    // As in a process whose task transition starts a handler, which starts one more sub-process itself.
    const start = process.trigger.OnExecutionStart
    const handlerStart = inProcess(transition('handler-start', 'ignored', 'handler-a', start, {}), 'handler')
    const nestedStart = inProcess(transition('nested-start', 'ignored', 'nested-a', start, {}), 'nested')
    const transitions = [
      subProcess(transition('close', 'state', 'a', close, {}, tasks('single')), 'handler', 'handler-step'),
      subProcess({ ...handlerStart, from: null }, 'nested', 'nested-step', { seed: 'value' }),
      inProcess(
        transition('handler-auto', 'handler-a', 'handler-b', AUTO, { title: request('handler-input') }),
        'handler'
      ),
      inProcess(transition('handler-manual', 'handler-a', 'handler-b', close, {}), 'handler'),
      { ...nestedStart, from: null },
      inProcess(transition('unrelated-start', 'ignored', 'x', start, {}), 'unrelated')
    ]
    const { model, execution } = fixture(transitions)
    const found = getToDoInputTransitions(model, execution, todo)
    expect(found.map((it) => it._id as string).sort()).toEqual([
      'close',
      'handler-auto',
      'handler-start',
      'nested-start'
    ])
    expect(Array.from(getToDoInputPlaceholders(found)).sort()).toEqual(['handler-step', 'nested-step', 'seed'])
    // The client fills the placeholders while collecting the input, so they are accepted.
    const input = { 'handler-step': { context: {}, changed: true }, 'nested-step': {}, 'handler-input': 'value' }
    expect(isToDoInputValid(input, todo, found)).toBe(true)
    expect(isToDoInputValid({ 'unrelated-step': {} }, todo, found)).toBe(false)
  })

  it('follows nothing when no transition is bound to the task', () => {
    const transitions = [
      transition('foreign', 'state', 'a', close, {}, tasks('foreign')),
      transition('auto-a', 'a', 'b', AUTO, {})
    ]
    expect(inputTransitions(transitions)).toEqual([])
  })
})

describe('task input', () => {
  const requests = [
    transition('first', 'state', 'a', close, {
      title: request('direct'),
      props: { owner: request('nested') },
      count: 1
    }),
    transition('second', 'a', 'b', AUTO, { requiredFields: request('virtual') })
  ]

  it('accepts the results of the task and the user requests of the transitions', () => {
    expect(Array.from(getToDoInputTypes(todo, requests).keys()).sort()).toEqual([
      'amount',
      'custom',
      'direct',
      'nested',
      'text',
      'virtual'
    ])
    const input = { text: 'a', amount: 1, custom: { any: true }, direct: 'b', virtual: { a: 1 } }
    expect(isToDoInputValid(input, todo, requests)).toBe(true)
    expect(isToDoInputValid({}, todo, [])).toBe(true)
  })

  it('rejects values that were not requested', () => {
    expect(getToDoInputError({ text: 'a', other: 1 }, todo, requests)).toEqual({
      reason: 'not-requested',
      keys: ['other']
    })
    expect(isToDoInputValid({ direct: 'b' }, todo, [])).toBe(false)
  })

  it('rejects values of a wrong primitive type and accepts empty ones', () => {
    expect(getToDoInputError({ text: 1 }, todo, [])).toEqual({ reason: 'wrong-type', keys: ['text'] })
    expect(isToDoInputValid({ amount: '1' }, todo, [])).toBe(false)
    expect(isToDoInputValid({ text: null, amount: undefined }, todo, [])).toBe(true)
  })

  it('rejects malformed input', () => {
    expect(getToDoInputError(null, todo, [])).toEqual({ reason: 'malformed', keys: [] })
    expect(isToDoInputValid('text', todo, [])).toBe(false)
    expect(isToDoInputValid([], todo, [])).toBe(false)
  })

  it('does not accept results of a task completed by all assignees', () => {
    const all: Partial<ProcessToDo> = { ...todoData, completionMode: 'all' }
    expect(isToDoInputValid({ text: 'a' }, all as ProcessToDo, [])).toBe(false)
  })

  it('splits the input into the values to apply and the keys to ignore', () => {
    const start = subProcess(transition('start', 'state', 'a', close, { title: request('direct') }), 'sub', 'sub-step')
    const input = { text: 'a', amount: 'wrong', direct: 'b', other: 1, 'sub-step': { context: {} } }
    expect(splitToDoInput(input, todo, [start])).toEqual({
      values: { text: 'a', direct: 'b' },
      rejected: ['amount', 'other']
    })
    expect(splitToDoInput(null, todo, [start])).toEqual({ values: {}, rejected: [] })
  })
})
