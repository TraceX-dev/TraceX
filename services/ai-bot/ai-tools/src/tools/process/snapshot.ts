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

import { type PlatformContext } from '@hcengineering/ai-core'
import card, { type Card } from '@hcengineering/card'
import type { Class, Doc, Ref } from '@hcengineering/core'
import { type IntlString, translate } from '@hcengineering/platform'
import process, {
  type ApproveRequest,
  type DiagnosticDependency,
  type EventButton,
  type Execution,
  type ExecutionError,
  type ExecutionReason,
  ExecutionStatus,
  type Process,
  type ProcessToDo,
  type State
} from '@hcengineering/process'
import type { ProcessActor } from './actor'
import { createPlannerContext } from './actor'
import {
  getApprovalForwardInputs,
  getEventForwardInputs,
  getEventTransitions,
  getTaskForwardInputs,
  getTaskInitialInputs,
  type ProcessInputDescriptor
} from './input-planner'

export type ProcessActionKind = 'task' | 'approval' | 'event' | 'rollback'

export interface ProcessActionSummary {
  id: string
  kind: ProcessActionKind
  executionId: string
  title: string
  description?: string
  actionType?: 'approve' | 'review'
  groupId?: string
  completionMode?: 'any' | 'all'
  eventType?: string
  inputError?: string
  inputs: ProcessInputDescriptor[]
}

export interface ProcessUnavailableActionSummary {
  id: string
  kind: 'event'
  executionId: string
  title: string
  reason: 'attachments_required' | 'no_matching_transition'
}

export interface ProcessActionRelationSummary {
  type: 'mutually_exclusive' | 'all_required' | 'shared_execution'
  reason:
    | 'task_group_any'
    | 'task_group_all'
    | 'approval_group_any'
    | 'approval_group_all'
    | 'same_event_type'
    | 'same_execution'
  executionId: string
  groupId?: string
  eventType?: string
  actionIds: string[]
}

export interface ProcessDiagnosticDependencySummary {
  id: string
  class: string
  matched?: boolean
  kind: 'execution' | 'task' | 'approval' | 'card' | 'other'
  title?: string
  state?: string
  status?: string
}

export interface ProcessDiagnosticReasonSummary {
  code: string
  message: string
  mode?: 'all' | 'any' | 'none'
  total?: number
  matched?: number
  dependencies?: ProcessDiagnosticDependencySummary[]
  fields?: string[]
  states?: string[]
  until?: number
}

export interface ProcessExecutionSourceSummary {
  card: string
  association?: string
  direction?: 'A' | 'B'
  field?: string
}

export interface ProcessExecutionSummary {
  id: string
  parentId?: string
  isSubprocess: boolean
  source?: ProcessExecutionSourceSummary
  process: { id: string, name: string }
  state: { id: string, title: string } | null
  status: string
  errors: string[]
  diagnostics?: {
    stateId: string
    checkedAt: number
    checks: Array<{
      transitionId: string
      status: 'waiting' | 'matched' | 'event' | 'not-evaluated' | 'error'
      checkedAt?: number
      reasons: ProcessDiagnosticReasonSummary[]
    }>
  }
}

export interface ProcessCardSnapshot {
  cardId: string
  executions: ProcessExecutionSummary[]
  actions: ProcessActionSummary[]
  unavailableActions: ProcessUnavailableActionSummary[]
  relations: ProcessActionRelationSummary[]
}

async function safeTranslate (
  label: IntlString | undefined,
  props: Record<string, unknown>,
  fallback: string
): Promise<string> {
  if (label === undefined) return fallback
  try {
    const value = await translate(label, props)
    return typeof value === 'string' && value !== '' ? value : fallback
  } catch {
    return fallback
  }
}

async function describeExecutionError (error: ExecutionError): Promise<string> {
  const props: Record<string, unknown> = { ...(error.props ?? {}) }
  for (const [key, label] of Object.entries(error.intlProps ?? {})) {
    props[key] = await safeTranslate(label, {}, String(label))
  }
  return await safeTranslate(error.error, props, String(error.error))
}

interface DependencyResolver {
  describe: (dependency: DiagnosticDependency) => Promise<ProcessDiagnosticDependencySummary>
}

function createDependencyResolver (toolCtx: PlatformContext): DependencyResolver {
  const cache = new Map<string, Promise<ProcessDiagnosticDependencySummary>>()
  const resolve = async (dependency: DiagnosticDependency): Promise<ProcessDiagnosticDependencySummary> => {
    const hierarchy = toolCtx.hierarchy
    const isClass = (base: Ref<Class<Doc>>): boolean =>
      dependency._class === base || hierarchy.isDerived(dependency._class, base)
    const isExecution = isClass(process.class.Execution)
    const isApproval = isClass(process.class.ApproveRequest)
    const isTodo = isClass(process.class.ProcessToDo)
    const isCard = isClass(card.class.Card)
    const kind: ProcessDiagnosticDependencySummary['kind'] = isExecution
      ? 'execution'
      : isApproval
        ? 'approval'
        : isTodo
          ? 'task'
          : isCard
            ? 'card'
            : 'other'
    const summary: ProcessDiagnosticDependencySummary = {
      id: String(dependency._id),
      class: String(dependency._class),
      ...(dependency.matched !== undefined ? { matched: dependency.matched } : {}),
      kind
    }
    const doc = await toolCtx.client.findOne<Doc>(dependency._class, { _id: dependency._id }).catch(() => undefined)
    if (doc === undefined) return summary
    if (kind === 'execution') {
      const execution = doc as Execution
      const definition = toolCtx.model.findObject<Process>(execution.process)
      const state = execution.currentState == null ? undefined : toolCtx.model.findObject<State>(execution.currentState)
      return {
        ...summary,
        title: definition?.name ?? String(execution.process),
        ...(state !== undefined ? { state: state.title } : {}),
        status: execution.status
      }
    }
    if (kind === 'task' || kind === 'approval') {
      const todo = doc as ProcessToDo & { approved?: boolean }
      const status =
        todo.doneOn != null
          ? kind === 'approval'
            ? todo.approved === true
              ? 'approved'
              : todo.approved === false
                ? 'rejected'
                : 'done'
            : 'done'
          : 'pending'
      return {
        ...summary,
        ...(typeof todo.title === 'string' ? { title: todo.title } : {}),
        status
      }
    }
    if (kind === 'card') {
      const title = (doc as unknown as { title?: unknown }).title
      return {
        ...summary,
        ...(typeof title === 'string' ? { title } : {})
      }
    }
    return summary
  }
  return {
    describe: (dependency) => {
      const key = `${dependency._class}:${dependency._id}`
      const existing = cache.get(key)
      if (existing !== undefined) return existing
      const promise = resolve(dependency)
      cache.set(key, promise)
      return promise
    }
  }
}

async function describeReason (
  reason: ExecutionReason,
  result: ProcessDiagnosticReasonSummary[],
  resolver: DependencyResolver
): Promise<void> {
  const dependencies =
    reason.dependencies !== undefined && reason.dependencies.length > 0
      ? await Promise.all(reason.dependencies.map(async (dependency) => await resolver.describe(dependency)))
      : undefined
  result.push({
    code: reason.code,
    message: await safeTranslate(reason.message, reason.params ?? {}, String(reason.message)),
    ...(reason.mode !== undefined ? { mode: reason.mode } : {}),
    ...(reason.total !== undefined ? { total: reason.total } : {}),
    ...(reason.matched !== undefined ? { matched: reason.matched } : {}),
    ...(dependencies !== undefined ? { dependencies } : {}),
    ...(reason.fields !== undefined ? { fields: [...reason.fields] } : {}),
    ...(reason.states !== undefined ? { states: reason.states.map(String) } : {}),
    ...(reason.until !== undefined ? { until: reason.until } : {})
  })
  for (const child of reason.children ?? []) {
    await describeReason(child, result, resolver)
  }
}

async function describeExecution (
  toolCtx: PlatformContext,
  execution: Execution,
  resolver: DependencyResolver
): Promise<ProcessExecutionSummary> {
  const definition = toolCtx.model.findObject<Process>(execution.process)
  const rawState = execution.currentState as Ref<State> | null | undefined
  const state = rawState == null ? undefined : toolCtx.model.findObject<State>(rawState)
  const errors = await Promise.all((execution.error ?? []).map(async (item) => await describeExecutionError(item)))
  const diagnostics = execution.diagnostics
  const diagnosticsState = diagnostics?.state as Ref<State> | null | undefined
  const matchingDiagnostics =
    diagnostics != null && diagnosticsState === rawState
      ? {
          stateId: String(diagnostics.state),
          checkedAt: diagnostics.checkedAt,
          checks: await Promise.all(
            diagnostics.checks.map(async (check) => {
              const reasons: ProcessDiagnosticReasonSummary[] = []
              for (const reason of check.reasons) {
                await describeReason(reason, reasons, resolver)
              }
              return {
                transitionId: String(check.transition),
                status: check.status,
                ...(check.checkedAt !== undefined ? { checkedAt: check.checkedAt } : {}),
                reasons
              }
            })
          )
        }
      : undefined
  return {
    id: execution._id,
    ...(execution.parentId !== undefined ? { parentId: execution.parentId } : {}),
    isSubprocess: execution.parentId !== undefined,
    ...(execution.source !== undefined
      ? {
          source: {
            card: execution.source.card,
            ...(execution.source.association !== undefined ? { association: execution.source.association } : {}),
            ...(execution.source.direction !== undefined ? { direction: execution.source.direction } : {}),
            ...(execution.source.field !== undefined ? { field: execution.source.field } : {})
          }
        }
      : {}),
    process: {
      id: execution.process,
      name: definition?.name ?? execution.process
    },
    state: state !== undefined ? { id: state._id, title: state.title } : null,
    status: execution.status,
    errors,
    ...(matchingDiagnostics !== undefined ? { diagnostics: matchingDiagnostics } : {})
  }
}

function describeInputPlanningError (error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') {
    return `Could not determine inputs: ${error.message}`
  }
  return 'Could not determine inputs for this action. Inspect the process definition or retry later.'
}

function mergeActionInputs (
  initial: ProcessInputDescriptor[],
  forwarded: ProcessInputDescriptor[]
): ProcessInputDescriptor[] {
  const result = [...initial]
  const seen = new Set(initial.map((item) => item.key))
  for (const item of forwarded) {
    if (seen.has(item.key)) continue
    seen.add(item.key)
    result.push(item)
  }
  return result
}

function isApprovalRequest (toolCtx: PlatformContext, todo: ProcessToDo): todo is ApproveRequest {
  return (
    todo._class === process.class.ApproveRequest ||
    toolCtx.hierarchy.isDerived(todo._class, process.class.ApproveRequest)
  )
}

function buildActionRelations (actions: ProcessActionSummary[]): ProcessActionRelationSummary[] {
  const relations: ProcessActionRelationSummary[] = []
  const groups = new Map<string, ProcessActionSummary[]>()
  for (const action of actions) {
    if (action.groupId === undefined) continue
    const key = `${action.executionId}:${action.groupId}`
    const list = groups.get(key) ?? []
    list.push(action)
    groups.set(key, list)
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const first = list[0]
    const approval = list.every((item) => item.kind === 'approval')
    const mode = first.completionMode === 'any' ? 'any' : 'all'
    relations.push({
      type: mode === 'any' ? 'mutually_exclusive' : 'all_required',
      reason: approval
        ? mode === 'any'
          ? 'approval_group_any'
          : 'approval_group_all'
        : mode === 'any'
          ? 'task_group_any'
          : 'task_group_all',
      executionId: first.executionId,
      ...(first.groupId !== undefined ? { groupId: first.groupId } : {}),
      actionIds: list.map((item) => item.id)
    })
  }
  const events = new Map<string, ProcessActionSummary[]>()
  for (const action of actions) {
    if (action.kind !== 'event' || action.eventType === undefined) continue
    const key = `${action.executionId}:${action.eventType}`
    const list = events.get(key) ?? []
    list.push(action)
    events.set(key, list)
  }
  for (const list of events.values()) {
    if (list.length < 2) continue
    const first = list[0]
    relations.push({
      type: 'mutually_exclusive',
      reason: 'same_event_type',
      executionId: first.executionId,
      ...(first.eventType !== undefined ? { eventType: first.eventType } : {}),
      actionIds: list.map((item) => item.id)
    })
  }
  const executions = new Map<string, ProcessActionSummary[]>()
  for (const action of actions) {
    const list = executions.get(action.executionId) ?? []
    list.push(action)
    executions.set(action.executionId, list)
  }
  for (const [executionId, list] of executions) {
    if (list.length < 2) continue
    relations.push({
      type: 'shared_execution',
      reason: 'same_execution',
      executionId,
      actionIds: list.map((item) => item.id)
    })
  }
  return relations
}

export async function getCardProcessSnapshot (
  toolCtx: PlatformContext,
  actor: ProcessActor,
  cardId: Ref<Card>
): Promise<ProcessCardSnapshot> {
  const executions = await toolCtx.client.findAll<Execution>(process.class.Execution, {
    card: cardId,
    status: ExecutionStatus.Active
  })
  const executionById = new Map(executions.map((execution) => [execution._id, execution]))
  const resolver = createDependencyResolver(toolCtx)
  const runs = await Promise.all(
    executions.map(async (execution) => await describeExecution(toolCtx, execution, resolver))
  )
  const planner = createPlannerContext(toolCtx, actor)
  const actions: ProcessActionSummary[] = []
  const unavailableActions: ProcessUnavailableActionSummary[] = []

  if (actor.canParticipate && executions.length > 0) {
    const todos = await toolCtx.client.findAll<ProcessToDo>(process.class.ProcessToDo, {
      execution: { $in: executions.map((execution) => execution._id) },
      user: actor.employee._id,
      doneOn: null
    })
    for (const todo of todos) {
      const execution = executionById.get(todo.execution)
      if (execution === undefined) continue
      const description =
        typeof todo.description === 'string' && todo.description.trim() !== '' ? todo.description : undefined
      if (isApprovalRequest(toolCtx, todo)) {
        let inputs: ProcessInputDescriptor[] = []
        let inputError: string | undefined
        try {
          inputs = await getApprovalForwardInputs(planner, execution, todo)
        } catch (error: unknown) {
          inputError = describeInputPlanningError(error)
        }
        actions.push({
          id: todo._id,
          kind: 'approval',
          executionId: todo.execution,
          title: todo.title ?? '',
          ...(description !== undefined ? { description } : {}),
          ...(todo.actionType !== undefined ? { actionType: todo.actionType } : {}),
          ...(todo.group !== undefined ? { groupId: todo.group } : {}),
          ...(todo.completionMode !== undefined ? { completionMode: todo.completionMode } : {}),
          ...(inputError !== undefined ? { inputError } : {}),
          inputs
        })
      } else {
        let inputs: ProcessInputDescriptor[] = []
        let inputError: string | undefined
        try {
          inputs = await getTaskInitialInputs(planner, execution, todo)
        } catch (error: unknown) {
          inputError = describeInputPlanningError(error)
        }
        if (inputError === undefined) {
          try {
            inputs = mergeActionInputs(inputs, await getTaskForwardInputs(planner, execution, todo))
          } catch (error: unknown) {
            inputError = describeInputPlanningError(error)
          }
        }
        actions.push({
          id: todo._id,
          kind: 'task',
          executionId: todo.execution,
          title: todo.title ?? '',
          ...(description !== undefined ? { description } : {}),
          ...(todo.group !== undefined ? { groupId: todo.group } : {}),
          ...(todo.completionMode !== undefined ? { completionMode: todo.completionMode } : {}),
          ...(inputError !== undefined ? { inputError } : {}),
          inputs
        })
      }
    }
  }

  if (!actor.isGuest && executions.length > 0) {
    const buttons = await toolCtx.client.findAll<EventButton>(process.class.EventButton, { card: cardId })
    for (const button of buttons) {
      const execution = executionById.get(button.execution)
      if (execution === undefined) continue
      if (button.user !== undefined && button.user !== actor.employee._id) continue
      if (button.requireAttachments === true) {
        unavailableActions.push({
          id: button._id,
          kind: 'event',
          executionId: button.execution,
          title: button.title,
          reason: 'attachments_required'
        })
        continue
      }
      if (getEventTransitions(planner, execution, button.eventType).length === 0) {
        unavailableActions.push({
          id: button._id,
          kind: 'event',
          executionId: button.execution,
          title: button.title,
          reason: 'no_matching_transition'
        })
        continue
      }
      let inputs: ProcessInputDescriptor[] = []
      let inputError: string | undefined
      try {
        inputs = await getEventForwardInputs(planner, execution, button)
      } catch (error: unknown) {
        inputError = describeInputPlanningError(error)
      }
      const description =
        typeof button.description === 'string' && button.description.trim() !== '' ? button.description : undefined
      actions.push({
        id: button._id,
        kind: 'event',
        executionId: button.execution,
        title: button.title,
        ...(description !== undefined ? { description } : {}),
        eventType: button.eventType,
        ...(inputError !== undefined ? { inputError } : {}),
        inputs
      })
    }
  }

  if (!actor.isGuest) {
    for (const execution of executions) {
      if ((execution.rollback?.length ?? 0) === 0) continue
      actions.push({
        id: execution._id,
        kind: 'rollback',
        executionId: execution._id,
        title: 'Rollback',
        inputs: []
      })
    }
  }

  return {
    cardId,
    executions: runs,
    actions,
    unavailableActions,
    relations: buildActionRelations(actions)
  }
}
