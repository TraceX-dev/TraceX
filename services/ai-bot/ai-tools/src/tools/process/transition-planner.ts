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

import type { Card } from '@hcengineering/card'
import { generateId, type Ref, type Space, SortingOrder } from '@hcengineering/core'
import process, {
  type Execution,
  ExecutionStatus,
  type ExecutionContext,
  parseContext,
  type Process,
  type State,
  type Transition
} from '@hcengineering/process'
import { type InputCollector } from './input-collector'
import type {
  InvalidProcessInput,
  ProcessInputDescriptor,
  ProcessInputsFailure,
  ProcessPlannerContext
} from './input-types'
import { pickTransition } from './trigger-checks'
import { planTransitionUserInputs } from './transition-fields'

interface SubProcessPlan {
  ok: boolean
  context?: ExecutionContext
  changed?: boolean
  inputs?: ProcessInputDescriptor[]
  missing?: string[]
  invalid?: InvalidProcessInput[]
}

async function planSubProcesses (
  ctx: ProcessPlannerContext,
  execution: Execution,
  space: Ref<Space>,
  transition: Transition,
  userContext: ExecutionContext,
  collector: InputCollector,
  depth: number
): Promise<SubProcessPlan> {
  let changed = false
  let current: ExecutionContext = { ...userContext }
  for (const action of transition.actions) {
    if (action.methodId !== process.method.RunSubProcess) continue
    const processId = action.params._id as Ref<Process> | undefined
    if (processId === undefined) continue
    const context: ExecutionContext = JSON.parse(JSON.stringify(action.params.context ?? {})) as ExecutionContext
    for (const [key, value] of Object.entries(context)) {
      const source = parseContext(value)
      if (source !== undefined && source.type === 'userRequest') {
        if (current[source.id] === undefined) continue
        ;(context as Record<string, unknown>)[key] = current[source.id]
      }
    }
    const initTransition = ctx.model.findAllSync<Transition>(
      process.class.Transition,
      { process: processId, from: null },
      { sort: { rank: SortingOrder.Ascending } }
    )[0]
    if (initTransition === undefined) continue
    const cardId = (action.params.card ?? execution.card) as Ref<Card>
    const mockExecution: Execution = {
      _id: generateId<Execution>(),
      process: processId,
      currentState: null as unknown as Ref<State>,
      card: cardId,
      rollback: [],
      context,
      status: ExecutionStatus.Active,
      space,
      _class: process.class.Execution,
      modifiedOn: 0,
      modifiedBy: ctx.user
    }
    const res = await newExecutionUserInputPlan(ctx, processId, space, mockExecution, true, collector, depth + 1)
    if (res === undefined) continue
    if (!res.ok) return collector.failure()
    if (action.context == null) continue
    const storedResult = {
      context: res.context,
      state: res.state,
      changed: res.changed
    }
    ;(current as Record<string, unknown>)[action.context._id] = storedResult
    current = { ...current, ...res.context }
    changed = true
  }
  return { ok: true, context: current, changed }
}

interface RequestUserInputSuccess {
  ok: true
  context: ExecutionContext
  state: Ref<State>
  changed: boolean
}

type RequestUserInputResult = RequestUserInputSuccess | ProcessInputsFailure

async function requestUserInputPlan (
  ctx: ProcessPlannerContext,
  processId: Ref<Process>,
  space: Ref<Space>,
  target: Transition,
  execution: Execution,
  userContext: ExecutionContext,
  inputContext: Record<string, unknown>,
  skipExisting: boolean,
  collector: InputCollector,
  depth: number
): Promise<RequestUserInputResult> {
  let current: ExecutionContext = { ...userContext }
  let changed = false
  const tr = await planTransitionUserInputs(ctx, processId, target, current, skipExisting, execution, collector)
  if (!tr.ok) return tr
  if (tr.changed) {
    current = { ...current, ...tr.context }
    changed = true
  }

  const sub = await planSubProcesses(ctx, execution, space, target, current, collector, depth)
  if (!sub.ok) return collector.failure()
  if (sub.changed === true && sub.context !== undefined) {
    current = { ...current, ...sub.context }
    changed = true
  }

  const nextAutoTransitions = ctx.model
    .findAllSync<Transition>(
      process.class.Transition,
      { process: processId, from: target.to },
      { sort: { rank: SortingOrder.Ascending } }
    )
    .filter(
      (item) => ctx.model.findObject(item.trigger)?.auto === true && item.trigger !== process.trigger.OnSubProcessesDone
    )
  if (nextAutoTransitions.length > 0) {
    const newExecution: Execution = {
      ...execution,
      context: current,
      currentState: target.to
    }
    const nextTransition = await pickTransition(ctx.client, newExecution, nextAutoTransitions, inputContext)
    if (nextTransition !== undefined) {
      if (depth >= 100) {
        collector.invalid.push({
          key: '',
          reason: 'transition_depth_limit',
          message: 'Transition depth limit reached.'
        })
        return collector.failure()
      }
      const recursive = await requestUserInputPlan(
        ctx,
        processId,
        space,
        nextTransition,
        newExecution,
        current,
        inputContext,
        false,
        collector,
        depth + 1
      )
      if (!recursive.ok) return recursive
      return {
        ok: true,
        context: recursive.context,
        state: recursive.state,
        changed: changed || recursive.changed
      }
    }
  }

  return { ok: true, context: current, state: target.to, changed }
}

async function newExecutionUserInputPlan (
  ctx: ProcessPlannerContext,
  processId: Ref<Process>,
  space: Ref<Space>,
  execution: Execution,
  skipExisting: boolean,
  collector: InputCollector,
  depth: number
): Promise<RequestUserInputResult | undefined> {
  const initTransition = ctx.model.findAllSync<Transition>(
    process.class.Transition,
    { process: processId, from: null },
    { sort: { rank: SortingOrder.Ascending } }
  )[0]
  if (initTransition === undefined) return undefined
  return await requestUserInputPlan(
    ctx,
    processId,
    space,
    initTransition,
    execution,
    execution.context,
    {},
    skipExisting,
    collector,
    depth
  )
}

export async function getNextStateUserInputPlan (
  ctx: ProcessPlannerContext,
  execution: Execution,
  transition: Transition,
  userContext: ExecutionContext,
  inputContext: Record<string, unknown>,
  collector: InputCollector,
  depth: number
): Promise<RequestUserInputResult | undefined> {
  const definition = ctx.model.findObject<Process>(execution.process)
  if (definition === undefined) return undefined
  return await requestUserInputPlan(
    ctx,
    execution.process,
    execution.space,
    transition,
    execution,
    userContext,
    inputContext,
    false,
    collector,
    depth
  )
}
