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

import core, { type ModelDb, type Ref, type Type } from '@hcengineering/core'
import process, {
  type Execution,
  type ExecutionContext,
  type Process,
  type ProcessToDo,
  type Transition
} from './index'
import { parseContext } from './utils'

type ToDoInputSource = Pick<ProcessToDo, '_id' | 'group' | 'results' | 'completionMode'>

/**
 * Task triggers are bound to a task or to its group by the `_id` parameter. It usually references the context
 * value of the step that created the tasks: a task id, a list of ids or a group id.
 */
function isToDoTransition (todo: ToDoInputSource, transition: Transition, context: ExecutionContext): boolean {
  const param = transition.triggerParams?._id
  const reference = parseContext(param)
  let target: unknown = param
  if (reference !== undefined) {
    target = reference.type === 'context' ? context[reference.id] : undefined
  }
  if (target == null) return false
  if (Array.isArray(target)) return target.includes(todo._id)
  return target === todo._id || target === todo.group
}

/**
 * Transitions whose user requests are asked when the task is completed. It mirrors the client, which asks for
 * the input of the task transition it picks, of the sub-processes the transition starts and then follows the
 * automatic transitions of the next states:
 * - the task transitions of the current state that are bound to this task or its group;
 * - the start transition of every sub-process started by a collected transition;
 * - every automatic transition reachable from them, since the server can not tell which ones will be taken.
 */
export function getToDoInputTransitions (
  model: Pick<ModelDb, 'findAllSync' | 'findObject'>,
  execution: Pick<Execution, 'process' | 'currentState' | 'context'>,
  todo: ToDoInputSource
): Transition[] {
  const queue = model
    .findAllSync(process.class.Transition, {
      process: execution.process,
      from: execution.currentState,
      trigger: {
        $in: [
          process.trigger.OnToDoClose,
          process.trigger.OnApproveRequestApproved,
          process.trigger.OnApproveRequestRejected
        ]
      }
    })
    .filter((transition) => isToDoTransition(todo, transition, execution.context))
  const res = new Map(queue.map((transition) => [transition._id, transition]))
  const add = (transition: Transition | undefined): void => {
    if (transition === undefined || res.has(transition._id)) return
    res.set(transition._id, transition)
    queue.push(transition)
  }
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const action of current.actions) {
      const sub: unknown = action.params?._id
      if (action.methodId !== process.method.RunSubProcess || typeof sub !== 'string') continue
      add(model.findAllSync(process.class.Transition, { process: sub as Ref<Process>, from: null })[0])
    }
    const next = model.findAllSync(process.class.Transition, { process: current.process, from: current.to })
    for (const transition of next) {
      if (transition.trigger === process.trigger.OnSubProcessesDone) continue
      if (model.findObject(transition.trigger)?.auto === true) add(transition)
    }
  }
  return Array.from(res.values())
}

/**
 * Context keys the client fills while it collects the input of sub-processes: the context of the step that
 * starts a sub-process and the initial context of the sub-process. They carry no user input, the server sets
 * them itself when it starts the sub-process. They are accepted in `ProcessToDo.input` and never applied.
 */
export function getToDoInputPlaceholders (transitions: Transition[]): Set<string> {
  const res = new Set<string>()
  for (const transition of transitions) {
    for (const action of transition.actions) {
      if (action.methodId !== process.method.RunSubProcess) continue
      if (action.context?._id != null) res.add(action.context._id)
      const initial: unknown = action.params?.context
      if (initial !== null && typeof initial === 'object') Object.keys(initial).forEach((key) => res.add(key))
    }
  }
  return res
}

/**
 * Context values that may be submitted with the completion of a task in `ProcessToDo.input`: the results of
 * the task, the user requests of `transitions`, see `getToDoInputTransitions`, and the sub-process placeholders.
 * The value is the expected type, `undefined` when the type is not checked.
 */
export function getToDoInputTypes (
  todo: ToDoInputSource,
  transitions: Transition[]
): Map<string, Type<any> | undefined> {
  const res = new Map<string, Type<any> | undefined>()
  for (const key of getToDoInputPlaceholders(transitions)) res.set(key, undefined)
  const collect = (value: unknown): void => {
    const context = parseContext(value)
    if (context?.type === 'userRequest' && !res.has(context.id)) res.set(context.id, undefined)
  }
  for (const transition of transitions) {
    for (const action of transition.actions) {
      for (const value of Object.values(action.params ?? {})) {
        if (typeof value === 'string') {
          collect(value)
        } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
          Object.values(value).forEach(collect)
        }
      }
    }
  }
  // A task completed by all assignees does not ask for results.
  for (const result of todo.completionMode === 'all' ? [] : (todo.results ?? [])) {
    res.set(result._id, result.type)
  }
  return res
}

function isInputValueValid (value: unknown, type: Type<any> | undefined): boolean {
  if (value == null || type === undefined) return true
  switch (type._class) {
    case core.class.TypeString:
    case core.class.RefTo:
      return typeof value === 'string'
    case core.class.TypeNumber:
    case core.class.TypeDate:
      return typeof value === 'number'
    case core.class.TypeBoolean:
      return typeof value === 'boolean'
    case core.class.ArrOf:
      return Array.isArray(value)
  }
  return true
}

/**
 * Why `input` can not be submitted with the completion of the task, `undefined` when it can: it contains only
 * the values the completion may carry.
 */
export function getToDoInputError (
  input: unknown,
  todo: ToDoInputSource,
  transitions: Transition[]
): { reason: 'malformed' | 'not-requested' | 'wrong-type', keys: string[] } | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { reason: 'malformed', keys: [] }
  const types = getToDoInputTypes(todo, transitions)
  const entries = Object.entries(input)
  const unknown = entries.filter(([key]) => !types.has(key)).map(([key]) => key)
  if (unknown.length > 0) return { reason: 'not-requested', keys: unknown }
  const mistyped = entries.filter(([key, value]) => !isInputValueValid(value, types.get(key))).map(([key]) => key)
  if (mistyped.length > 0) return { reason: 'wrong-type', keys: mistyped }
}

/**
 * Whether `input` contains only the values the completion of the task may carry.
 */
export function isToDoInputValid (
  input: unknown,
  todo: ToDoInputSource,
  transitions: Transition[]
): input is Record<string, any> {
  return getToDoInputError(input, todo, transitions) === undefined
}

/**
 * Splits `input` into the values to merge into the execution context and the keys that can not be accepted.
 * Sub-process placeholders are neither: they are accepted and not applied. A value is judged by itself, so a
 * key that is not requested any more, e.g. after the execution left the state, does not discard the rest.
 */
export function splitToDoInput (
  input: unknown,
  todo: ToDoInputSource,
  transitions: Transition[]
): { values: Record<string, any>, rejected: string[] } {
  const values: Record<string, any> = {}
  const rejected: string[] = []
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { values, rejected }
  const types = getToDoInputTypes(todo, transitions)
  const placeholders = getToDoInputPlaceholders(transitions)
  for (const [key, value] of Object.entries(input)) {
    if (placeholders.has(key)) continue
    if (types.has(key) && isInputValueValid(value, types.get(key))) {
      values[key] = value
    } else {
      rejected.push(key)
    }
  }
  return { values, rejected }
}
