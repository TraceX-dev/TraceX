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

import { type PlatformContext, type ToolExecutorError, toolFail, toolOk } from '@hcengineering/ai-core'
import type { Card } from '@hcengineering/card'
import { type ApplyOperations, type Client, type Ref } from '@hcengineering/core'
import process, {
  type ApproveRequest,
  type EventButton,
  type Execution,
  type ExecutionContext,
  type ExecutionDiagnostics,
  ExecutionStatus,
  type ProcessToDo
} from '@hcengineering/process'
import type { ProcessInputsFailure } from './input-planner'
import { getCardProcessSnapshot, type ProcessCardSnapshot } from './snapshot'
import type { ProcessActor } from './actor'

export const DEFAULT_WAIT_MS = 5000
export const MAX_WAIT_MS = 15000
const POLL_INTERVAL_MS = 75
const QUIESCENCE_WINDOW_MS = 500

export interface CompletedProcessAction {
  id: string
  kind: 'task' | 'approval' | 'event' | 'rollback'
  executionId: string
}

export interface ProcessMutationResult {
  accepted: true
  settled: boolean
  action: CompletedProcessAction
  snapshot?: ProcessCardSnapshot
  snapshotUnavailable?: boolean
  warning?: string
}

export interface ProcessMutationFailureOutput {
  accepted: false
  error: ToolExecutorError
}

export interface ProcessMutationFailureResult {
  ok: true
  output: ProcessMutationFailureOutput
}

export function processFailureResult (
  message: string,
  code: string = 'tool_error',
  options?: { details?: unknown, retryable?: boolean }
): ProcessMutationFailureResult {
  const { error } = toolFail(message, code, options)
  return toolOk({ accepted: false, error })
}

export interface ProcessObservableState {
  signature: string
  hasInitializing: boolean
}

export function normalizeWaitMs (waitMs: number | undefined): number | undefined {
  if (waitMs === undefined) return DEFAULT_WAIT_MS
  if (!Number.isFinite(waitMs) || !Number.isInteger(waitMs) || waitMs < 0 || waitMs > MAX_WAIT_MS) {
    return undefined
  }
  return waitMs
}

export function valuesEqual (left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => valuesEqual(value, right[index]))
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(
    (key) =>
      Object.hasOwn(right, key) &&
      valuesEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
  )
}

export function changedContextValues (original: ExecutionContext, next: ExecutionContext): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(next)) {
    if (!valuesEqual(value, (original as Record<string, unknown>)[key])) {
      input[key] = value
    }
  }
  return input
}

function canonicalValue (value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) result[key] = canonicalValue(entry)
    }
    return result
  }
  return value
}

function diagnosticsSignature (diagnostics: ExecutionDiagnostics | null | undefined): unknown {
  if (diagnostics == null) return null
  return {
    state: diagnostics.state,
    checks: diagnostics.checks.map((check) => ({
      transition: check.transition,
      status: check.status,
      reasons: check.reasons
    }))
  }
}

export function executionSignature (execution: Execution): string {
  return JSON.stringify(
    canonicalValue({
      currentState: execution.currentState,
      status: execution.status,
      context: execution.context,
      error: execution.error,
      result: execution.result,
      diagnostics: diagnosticsSignature(execution.diagnostics),
      rollbackLength: execution.rollback?.length ?? 0
    })
  )
}

interface ObservableActionExclusion {
  id: string
  kind: CompletedProcessAction['kind']
}

interface ObservableReadOptions {
  exclude?: ObservableActionExclusion
  expectedContext?: ExecutionContext
  expectedExecutionId?: Ref<Execution>
}

async function readObservableState (
  client: Client,
  cardId: Ref<Card>,
  options: ObservableReadOptions = {}
): Promise<ProcessObservableState> {
  const executions = await client.findAll<Execution>(process.class.Execution, {
    card: cardId,
    status: ExecutionStatus.Active
  })
  const executionIds = executions.map((execution) => execution._id)
  const todos =
    executionIds.length === 0
      ? []
      : await client.findAll<ProcessToDo>(process.class.ProcessToDo, {
          execution: { $in: executionIds },
          doneOn: null
        })
  const buttons = await client.findAll<EventButton>(process.class.EventButton, { card: cardId })

  const normalizedExecutions = executions
    .map((execution) => {
      const context =
        options.expectedContext !== undefined && execution._id === options.expectedExecutionId
          ? options.expectedContext
          : execution.context
      return {
        id: execution._id,
        process: execution.process,
        currentState: execution.currentState ?? null,
        status: execution.status,
        error: execution.error ?? null,
        context,
        result: execution.result ?? null,
        rollbackLength: execution.rollback?.length ?? 0,
        parentId: execution.parentId ?? null,
        diagnostics: diagnosticsSignature(execution.diagnostics)
      }
    })
    .sort((a, b) => a.id.localeCompare(b.id))

  const normalizedTodos = todos
    .filter(
      (todo) =>
        !(
          options.exclude !== undefined &&
          (options.exclude.kind === 'task' || options.exclude.kind === 'approval') &&
          todo._id === options.exclude.id
        )
    )
    .map((todo) => ({
      id: todo._id,
      class: todo._class,
      execution: todo.execution,
      user: todo.user,
      title: todo.title,
      group: todo.group ?? null,
      completionMode: todo.completionMode ?? null,
      doneOn: todo.doneOn ?? null,
      approved: (todo as ApproveRequest).approved ?? null,
      askRequired: todo.askRequired ?? null,
      askAllFields: todo.askAllFields ?? null,
      results: todo.results ?? null
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  const normalizedButtons = buttons
    .filter((button) => !(options.exclude?.kind === 'event' && button._id === options.exclude.id))
    .map((button) => ({
      id: button._id,
      execution: button.execution,
      eventType: button.eventType,
      user: button.user ?? null,
      requireAttachments: button.requireAttachments ?? null,
      title: button.title
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  return {
    signature: JSON.stringify(
      canonicalValue({
        executions: normalizedExecutions,
        todos: normalizedTodos,
        buttons: normalizedButtons
      })
    ),
    hasInitializing: executions.some((execution) => execution.currentState == null)
  }
}

export async function captureProcessObservableState (
  client: Client,
  cardId: Ref<Card>,
  action: CompletedProcessAction,
  execution: Execution,
  expectedContext: ExecutionContext | undefined
): Promise<ProcessObservableState> {
  return await readObservableState(client, cardId, {
    exclude: { id: action.id, kind: action.kind },
    ...(expectedContext !== undefined ? { expectedContext } : {}),
    expectedExecutionId: execution._id
  })
}

export function inputFailureResult (failure: ProcessInputsFailure): ProcessMutationFailureResult {
  const hasInvalid = failure.invalid.length > 0
  const inputKeys = new Set(failure.inputs.map((input) => input.key))
  const neededKeys = new Set([
    ...failure.missing,
    ...failure.invalid.map((item) => item.key).filter((key) => inputKeys.has(key))
  ])
  const inputs = neededKeys.size > 0 ? failure.inputs.filter((input) => neededKeys.has(input.key)) : failure.inputs
  return processFailureResult(
    hasInvalid
      ? 'Correct the invalid or unknown inputs and retry. Pass only missing, invalid or changed keys; valid prefilled values are applied automatically when omitted.'
      : 'Provide only the missing inputs and retry. Valid prefilled values are applied automatically when omitted.',
    hasInvalid ? 'input_invalid' : 'input_required',
    {
      details: {
        inputs,
        ...(failure.missing.length > 0 ? { missing: failure.missing } : {}),
        ...(failure.invalid.length > 0 ? { invalid: failure.invalid } : {})
      }
    }
  )
}

export async function commitProcessBatch (batch: ApplyOperations): Promise<'committed' | 'rejected' | 'unknown'> {
  try {
    const result = await batch.commit()
    return result.result ? 'committed' : 'rejected'
  } catch {
    return 'unknown'
  }
}

export function actionOutcomeUnknownResult (
  action: CompletedProcessAction,
  cardId: Ref<Card>
): ProcessMutationFailureResult {
  return processFailureResult(
    'The action outcome could not be confirmed. Do not repeat this action automatically; call process_card_actions to verify the updated process state first.',
    'action_outcome_unknown',
    {
      retryable: false,
      details: { cardId, actionId: action.id, kind: action.kind }
    }
  )
}

export async function finishAcceptedAction (
  toolCtx: PlatformContext,
  actor: ProcessActor,
  cardId: Ref<Card>,
  execution: Execution,
  expectedContext: ExecutionContext | undefined,
  waitMs: number,
  action: CompletedProcessAction,
  baseline?: ProcessObservableState
): Promise<ProcessMutationResult> {
  const warnings: string[] = []
  let settled = false
  try {
    settled = await waitForProcessQuiescence(
      toolCtx.client,
      cardId,
      execution,
      expectedContext,
      waitMs,
      action,
      baseline
    )
  } catch {
    warnings.push('Could not confirm process stabilization; settled is false. Do not repeat this action.')
  }
  if (!settled) {
    warnings.push(
      'The action was accepted, but no stabilized process state was confirmed within waitMs. Do not repeat it; call process_card_actions later to check progress.'
    )
  }
  let snapshot: ProcessCardSnapshot | undefined
  let snapshotUnavailable = false
  try {
    snapshot = await readSnapshot(toolCtx, actor, cardId)
  } catch {
    snapshotUnavailable = true
    warnings.push(
      'The action was accepted, but the refreshed snapshot could not be read. Call process_card_actions later; do not repeat this action.'
    )
  }
  return {
    accepted: true,
    settled,
    action,
    ...(snapshot !== undefined ? { snapshot } : {}),
    ...(snapshotUnavailable ? { snapshotUnavailable: true } : {}),
    ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {})
  }
}

export async function actionNotAvailable (
  toolCtx: PlatformContext,
  actor: ProcessActor,
  cardId: Ref<Card>,
  message: string
): Promise<ProcessMutationFailureResult> {
  const snapshot = await getCardProcessSnapshot(toolCtx, actor, cardId).catch(() => undefined)
  return processFailureResult(message, 'action_not_available', {
    details: snapshot !== undefined ? { snapshot } : undefined
  })
}

export async function readSnapshot (
  toolCtx: PlatformContext,
  actor: ProcessActor,
  cardId: Ref<Card>
): Promise<ProcessCardSnapshot> {
  return await getCardProcessSnapshot(toolCtx, actor, cardId)
}

async function hasExecutionProgress (
  client: Client,
  execution: Execution,
  expectedContext: ExecutionContext | undefined
): Promise<boolean> {
  const current = await client.findOne<Execution>(process.class.Execution, { _id: execution._id })
  if (current === undefined) return true
  const baseline = executionSignature(
    expectedContext !== undefined ? { ...execution, context: expectedContext } : execution
  )
  return executionSignature(current) !== baseline
}

export async function waitForProcessQuiescence (
  client: Client,
  cardId: Ref<Card>,
  execution: Execution,
  expectedContext: ExecutionContext | undefined,
  waitMs: number,
  action: CompletedProcessAction,
  baseline?: ProcessObservableState
): Promise<boolean> {
  const deadline = Date.now() + waitMs
  const quietMs = waitMs === 0 ? 0 : QUIESCENCE_WINDOW_MS
  let reactionSeen = false
  let lastSignature: string | undefined
  let stableSince: number | undefined
  while (true) {
    const state = await readObservableState(client, cardId, {
      exclude: { id: action.id, kind: action.kind }
    })
    if (!reactionSeen) {
      reactionSeen =
        baseline !== undefined
          ? baseline.signature !== state.signature
          : await hasExecutionProgress(client, execution, expectedContext)
    }
    if (reactionSeen && !state.hasInitializing) {
      const now = Date.now()
      if (lastSignature !== state.signature) {
        lastSignature = state.signature
        stableSince = now
      }
      if (stableSince !== undefined && (quietMs === 0 || now - stableSince >= quietMs)) {
        return true
      }
    } else {
      lastSignature = undefined
      stableSince = undefined
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) return false
    await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_INTERVAL_MS, remaining)))
  }
}
