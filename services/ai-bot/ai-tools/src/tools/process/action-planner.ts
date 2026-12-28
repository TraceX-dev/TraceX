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

import type { Ref } from '@hcengineering/core'
import { SortingOrder } from '@hcengineering/core'
import process, { type Execution, parseContext, type ProcessToDo, type Transition } from '@hcengineering/process'
import type { Card } from '@hcengineering/card'
import { InputCollector, finishPlan } from './input-collector'
import type { ProcessPlannerContext, TransitionPlanResult } from './input-types'
import { runResultStage } from './task-results'
import { pickTransition } from './trigger-checks'
import { getNextStateUserInputPlan } from './transition-planner'

function transitionParamMatches (
  execution: Execution,
  transition: Transition,
  key: string,
  expected: string[]
): boolean {
  const raw = transition.triggerParams?.[key]
  if (raw === undefined) return false
  let value: unknown = raw
  if (typeof raw === 'string') {
    const parsed = parseContext(raw)
    if (parsed?.type === 'context') {
      const resolved = execution.context[parsed.id]
      if (resolved === undefined) return true
      value = resolved
    }
  }
  if (typeof value === 'string') return expected.includes(value)
  if (Array.isArray(value)) return value.some((item) => typeof item === 'string' && expected.includes(item))
  return false
}

export function getEventTransitions (ctx: ProcessPlannerContext, execution: Execution, eventType: string): Transition[] {
  return ctx.model
    .findAllSync<Transition>(
      process.class.Transition,
      {
        process: execution.process,
        from: execution.currentState,
        trigger: process.trigger.OnEvent
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
    .filter((transition) => transitionParamMatches(execution, transition, 'eventType', [eventType]))
}

export async function planTaskCompletion (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo,
  supplied: Record<string, unknown>
): Promise<TransitionPlanResult> {
  const collector = new InputCollector(supplied)
  const resultStage = await runResultStage(ctx, execution, todo, collector)
  if (!resultStage.ok) {
    return collector.failure()
  }
  const baseContext = resultStage.active && resultStage.context !== undefined ? resultStage.context : execution.context
  const transitions = ctx.model.findAllSync<Transition>(
    process.class.Transition,
    {
      process: execution.process,
      from: execution.currentState,
      trigger: process.trigger.OnToDoClose
    },
    { sort: { rank: SortingOrder.Ascending } }
  )
  const inputContext = { ...baseContext, todo }
  const transition = await pickTransition(ctx.client, execution, transitions, inputContext)
  if (transition === undefined) {
    return finishPlan(collector, {
      ok: true,
      context: baseContext,
      changed: resultStage.active,
      ...(resultStage.active ? { contextToSave: baseContext } : {})
    })
  }
  const next = await getNextStateUserInputPlan(ctx, execution, transition, baseContext, inputContext, collector, 0)
  if (next === undefined) {
    return finishPlan(collector, {
      ok: true,
      context: baseContext,
      changed: resultStage.active,
      ...(resultStage.active ? { contextToSave: baseContext } : {})
    })
  }
  if (!next.ok) return next
  if (next.changed) {
    return finishPlan(collector, { ok: true, context: next.context, changed: true, contextToSave: next.context })
  }
  return finishPlan(collector, {
    ok: true,
    context: baseContext,
    changed: resultStage.active,
    ...(resultStage.active ? { contextToSave: baseContext } : {})
  })
}

export async function planApprovalDecision (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo,
  approved: boolean,
  supplied: Record<string, unknown>
): Promise<TransitionPlanResult> {
  const collector = new InputCollector(supplied)
  const updatedTodo = { ...todo, approved, doneOn: Date.now() }
  const inputContext = { ...execution.context, todo: updatedTodo }
  const transitions = ctx.model.findAllSync<Transition>(
    process.class.Transition,
    {
      process: execution.process,
      from: execution.currentState,
      trigger: approved ? process.trigger.OnApproveRequestApproved : process.trigger.OnApproveRequestRejected
    },
    { sort: { rank: SortingOrder.Ascending } }
  )
  const transition = await pickTransition(ctx.client, execution, transitions, inputContext)
  if (transition === undefined) {
    return finishPlan(collector, { ok: true, context: execution.context, changed: false })
  }
  const next = await getNextStateUserInputPlan(
    ctx,
    execution,
    transition,
    execution.context,
    inputContext,
    collector,
    0
  )
  if (next === undefined) return finishPlan(collector, { ok: true, context: execution.context, changed: false })
  if (!next.ok) return next
  if (next.changed) {
    return finishPlan(collector, { ok: true, context: next.context, changed: true, contextToSave: next.context })
  }
  return finishPlan(collector, { ok: true, context: execution.context, changed: false })
}

export async function planEventAction (
  ctx: ProcessPlannerContext,
  execution: Execution,
  eventButton: { eventType: string, card: Ref<Card> },
  supplied: Record<string, unknown>
): Promise<TransitionPlanResult> {
  const collector = new InputCollector(supplied)
  const transitions = getEventTransitions(ctx, execution, eventButton.eventType)
  if (transitions.length === 0) {
    return { ok: true, context: execution.context, changed: false }
  }
  const userInput = await ctx.client.findOne(process.class.EventButton, {
    execution: execution._id,
    card: eventButton.card,
    eventType: eventButton.eventType
  })
  const inputContext = { ...execution.context, eventType: eventButton.eventType, userInput }
  const transition = await pickTransition(ctx.client, execution, transitions, inputContext)
  if (transition === undefined) {
    return finishPlan(collector, { ok: true, context: execution.context, changed: false })
  }
  const next = await getNextStateUserInputPlan(
    ctx,
    execution,
    transition,
    execution.context,
    inputContext,
    collector,
    0
  )
  if (next === undefined) return finishPlan(collector, { ok: true, context: execution.context, changed: false })
  if (!next.ok) return next
  if (next.changed) {
    return finishPlan(collector, { ok: true, context: next.context, changed: true, contextToSave: next.context })
  }
  return finishPlan(collector, { ok: true, context: execution.context, changed: false })
}
