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

import card from '@hcengineering/card'
import { SortingOrder } from '@hcengineering/core'
import process, {
  type ApproveRequest,
  type EventButton,
  type Execution,
  parseContext,
  type Process,
  type ProcessToDo,
  type State,
  type Transition,
  type Trigger
} from '@hcengineering/process'
import type { ProcessInputBranch, ProcessInputDescriptor, ProcessPlannerContext } from './input-types'
import { getActionUserRequestInputs, getVirtualRequestContext } from './input-utils'
import { buildRequestFields } from './transition-fields'

function triggerParamValue (execution: Execution, raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  const parsed = parseContext(raw)
  if (parsed?.type === 'context') return execution.context[parsed.id]
  return raw
}

function transitionParamMatches (
  execution: Execution,
  transition: Transition,
  key: string,
  expected: string[]
): boolean {
  const raw = transition.triggerParams?.[key]
  if (raw === undefined) return false
  if (typeof raw === 'string') {
    const parsed = parseContext(raw)
    if (parsed?.type === 'context') {
      const resolved = execution.context[parsed.id]
      if (resolved === undefined) return true
      return typeof resolved === 'string' && expected.includes(resolved)
    }
  }
  const value = triggerParamValue(execution, raw)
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

function mergeForwardDescriptor (
  result: Map<string, ProcessInputDescriptor>,
  key: string,
  base: Omit<ProcessInputDescriptor, 'key'>,
  branch: ProcessInputBranch | undefined
): void {
  const existing = result.get(key)
  if (existing !== undefined) {
    if (branch !== undefined) {
      const branches = existing.branches ?? []
      if (
        !branches.some(
          (item) =>
            item.decision === branch.decision &&
            item.transitionId === branch.transitionId &&
            item.toStateId === branch.toStateId
        )
      ) {
        existing.branches = [...branches, branch]
      }
    }
    return
  }
  result.set(key, {
    ...base,
    key,
    ...(branch !== undefined ? { branches: [branch] } : {})
  })
}

async function buildTransitionBranch (
  ctx: ProcessPlannerContext,
  transition: Transition,
  decision: 'approve' | 'reject' | undefined
): Promise<ProcessInputBranch> {
  const state = transition.to === null ? undefined : ctx.model.findObject<State>(transition.to)
  return {
    ...(decision !== undefined ? { decision } : {}),
    transitionId: transition._id,
    ...(transition.to !== null ? { toStateId: transition.to } : {}),
    ...(state !== undefined ? { toStateTitle: state.title } : {})
  }
}

async function collectTransitionForwardInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  transition: Transition,
  decision: 'approve' | 'reject' | undefined,
  result: Map<string, ProcessInputDescriptor>,
  visited: Set<string>,
  depth: number
): Promise<void> {
  if (depth > 20 || visited.has(transition._id)) return
  const definition = ctx.model.findObject<Process>(execution.process)
  if (definition === undefined) return
  visited.add(transition._id)
  const branch = await buildTransitionBranch(ctx, transition, decision)
  for (const action of transition.actions) {
    if (action == null) continue
    const { virtualContext, virtualKey } = getVirtualRequestContext(action)
    const inputs = getActionUserRequestInputs(action)
    const needsCard = inputs.some((input) => parseContext(input.selectionSpace)?.type === 'attribute')
    const cardDoc =
      needsCard && execution.card !== undefined
        ? await ctx.client.findOne(card.class.Card, { _id: execution.card })
        : undefined
    const fieldsMeta = await buildRequestFields(
      ctx,
      definition,
      action,
      cardDoc,
      execution,
      execution.context,
      virtualContext,
      virtualKey,
      inputs
    )
    for (const meta of fieldsMeta) {
      const key = meta.candidate !== undefined && meta.candidate.trim() !== '' ? meta.candidate : meta.fallback
      mergeForwardDescriptor(result, key, meta.base, branch)
    }
  }
  const nextAutoTransitions = ctx.model
    .findAllSync<Transition>(
      process.class.Transition,
      {
        process: execution.process,
        from: transition.to
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
    .filter((item) => {
      const trigger = ctx.model.findObject<Trigger>(item.trigger)
      return (
        trigger?.auto === true &&
        item.trigger !== process.trigger.OnSubProcessesDone &&
        item.trigger !== process.trigger.OnApproveRequestApproved &&
        item.trigger !== process.trigger.OnApproveRequestRejected &&
        item.trigger !== process.trigger.OnToDoClose &&
        item.trigger !== process.trigger.OnEvent
      )
    })
  for (const next of nextAutoTransitions) {
    await collectTransitionForwardInputs(ctx, execution, next, decision, result, visited, depth + 1)
  }
}

async function collectForwardInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  transitionPlans: Array<{ transition: Transition, decision?: 'approve' | 'reject' }>
): Promise<ProcessInputDescriptor[]> {
  const result = new Map<string, ProcessInputDescriptor>()
  for (const plan of transitionPlans) {
    await collectTransitionForwardInputs(ctx, execution, plan.transition, plan.decision, result, new Set<string>(), 0)
  }
  return Array.from(result.values())
}

export async function getTaskForwardInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo
): Promise<ProcessInputDescriptor[]> {
  const ids = [todo._id, ...(todo.group !== undefined ? [todo.group] : [])]
  let transitions = ctx.model
    .findAllSync<Transition>(
      process.class.Transition,
      {
        process: execution.process,
        from: execution.currentState,
        trigger: process.trigger.OnToDoClose
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
    .filter((transition) => transitionParamMatches(execution, transition, '_id', ids))
  if (todo.completionMode !== 'any' && todo.group !== undefined) {
    const groupTodos = await ctx.client.findAll<ProcessToDo>(process.class.ProcessToDo, {
      execution: execution._id,
      group: todo.group
    })
    if (groupTodos.some((item) => item._id !== todo._id && item.doneOn == null)) {
      transitions = []
    }
  }
  return await collectForwardInputs(
    ctx,
    execution,
    transitions.map((transition) => ({ transition }))
  )
}

export async function getApprovalForwardInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  approval: ApproveRequest
): Promise<ProcessInputDescriptor[]> {
  const ids = [approval.group, approval._id]
  const groupApprovals = await ctx.client.findAll<ApproveRequest>(process.class.ApproveRequest, {
    execution: execution._id,
    group: approval.group
  })
  const canApprove =
    approval.completionMode === 'any'
      ? !groupApprovals.some((item) => item._id !== approval._id && item.approved === false)
      : groupApprovals.every((item) => item._id === approval._id || item.approved === true)
  const transitions = ctx.model
    .findAllSync<Transition>(
      process.class.Transition,
      {
        process: execution.process,
        from: execution.currentState
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
    .filter(
      (transition) =>
        (transition.trigger === process.trigger.OnApproveRequestApproved ||
          transition.trigger === process.trigger.OnApproveRequestRejected) &&
        transitionParamMatches(execution, transition, '_id', ids) &&
        (transition.trigger !== process.trigger.OnApproveRequestApproved || canApprove)
    )
  return await collectForwardInputs(
    ctx,
    execution,
    transitions.map((transition) => ({
      transition,
      decision: transition.trigger === process.trigger.OnApproveRequestApproved ? 'approve' : 'reject'
    }))
  )
}

export async function getEventForwardInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  event: EventButton
): Promise<ProcessInputDescriptor[]> {
  const transitions = getEventTransitions(ctx, execution, event.eventType)
  return await collectForwardInputs(
    ctx,
    execution,
    transitions.map((transition) => ({ transition }))
  )
}
