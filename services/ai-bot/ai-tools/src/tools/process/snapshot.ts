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
import { getEventTransitions } from './input-planner'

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
  kind: 'execution' | 'task' | 'approval' | 'card' | 'other'
  matched?: boolean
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

export interface ProcessExecutionSummary {
  id: string
  parentId?: string
  isSubprocess: boolean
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

function dependencyKind (
  hierarchy: PlatformContext['hierarchy'],
  dependency: DiagnosticDependency
): ProcessDiagnosticDependencySummary['kind'] {
  const isClass = (base: Ref<Class<Doc>>): boolean =>
    dependency._class === base || hierarchy.isDerived(dependency._class, base)
  if (isClass(process.class.Execution)) return 'execution'
  if (isClass(process.class.ApproveRequest)) return 'approval'
  if (isClass(process.class.ProcessToDo)) return 'task'
  if (isClass(card.class.Card)) return 'card'
  return 'other'
}

async function describeReason (
  toolCtx: PlatformContext,
  reason: ExecutionReason,
  result: ProcessDiagnosticReasonSummary[]
): Promise<void> {
  result.push({
    code: reason.code,
    message: await safeTranslate(reason.message, reason.params ?? {}, String(reason.message)),
    ...(reason.mode !== undefined ? { mode: reason.mode } : {}),
    ...(reason.total !== undefined ? { total: reason.total } : {}),
    ...(reason.matched !== undefined ? { matched: reason.matched } : {}),
    ...(reason.dependencies !== undefined && reason.dependencies.length > 0
      ? {
          dependencies: reason.dependencies.map((dependency) => ({
            id: String(dependency._id),
            kind: dependencyKind(toolCtx.hierarchy, dependency),
            ...(dependency.matched !== undefined ? { matched: dependency.matched } : {})
          }))
        }
      : {}),
    ...(reason.fields !== undefined ? { fields: [...reason.fields] } : {}),
    ...(reason.states !== undefined ? { states: reason.states.map(String) } : {}),
    ...(reason.until !== undefined ? { until: reason.until } : {})
  })
  for (const child of reason.children ?? []) {
    await describeReason(toolCtx, child, result)
  }
}

async function describeExecution (toolCtx: PlatformContext, execution: Execution): Promise<ProcessExecutionSummary> {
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
                await describeReason(toolCtx, reason, reasons)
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
  const runs = await Promise.all(executions.map(async (execution) => await describeExecution(toolCtx, execution)))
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
      if (!executionById.has(todo.execution)) continue
      const description =
        typeof todo.description === 'string' && todo.description.trim() !== '' ? todo.description : undefined
      const base = {
        id: todo._id,
        executionId: todo.execution,
        title: todo.title ?? '',
        ...(description !== undefined ? { description } : {}),
        ...(todo.group !== undefined ? { groupId: todo.group } : {}),
        ...(todo.completionMode !== undefined ? { completionMode: todo.completionMode } : {})
      }
      actions.push(
        isApprovalRequest(toolCtx, todo)
          ? {
              ...base,
              kind: 'approval',
              ...(todo.actionType !== undefined ? { actionType: todo.actionType } : {})
            }
          : { ...base, kind: 'task' }
      )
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
      const description =
        typeof button.description === 'string' && button.description.trim() !== '' ? button.description : undefined
      actions.push({
        id: button._id,
        kind: 'event',
        executionId: button.execution,
        title: button.title,
        ...(description !== undefined ? { description } : {}),
        eventType: button.eventType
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
        title: 'Rollback'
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
