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

import { type PlatformContext, createTool, toolOk } from '@hcengineering/ai-core'
import card, { type Card } from '@hcengineering/card'
import type { DocumentUpdate, Ref } from '@hcengineering/core'
import process, { type Execution, ExecutionStatus, type ProcessToDo } from '@hcengineering/process'
import { Type } from 'typebox'
import { createPlannerContext, resolveProcessActor } from './actor'
import { planTaskCompletion } from './input-planner'
import {
  actionNotAvailable,
  actionOutcomeUnknownResult,
  captureProcessObservableState,
  changedContextValues,
  commitProcessBatch,
  finishAcceptedAction,
  inputFailureResult,
  normalizeWaitMs,
  processFailureResult,
  type CompletedProcessAction
} from './mutation-helpers'
import {
  ProcessInputsMapSchema,
  ProcessInputValueInstructions,
  ProcessMutationOutputSchema,
  ProcessWaitMsSchema
} from './schemas'
import { processCompleteTaskToolId } from './tool-ids'

export const ProcessCompleteTaskInputSchema = Type.Object(
  {
    cardId: Type.String({ minLength: 1, description: 'Stable card identifier.' }),
    taskId: Type.String({ minLength: 1, description: 'Stable task ID from process_card_actions.' }),
    inputs: Type.Optional(ProcessInputsMapSchema),
    waitMs: ProcessWaitMsSchema
  },
  { additionalProperties: false, description: 'Parameters for completing an assigned process task.' }
)

export const processCompleteTaskTool = createTool({
  name: processCompleteTaskToolId,
  title: 'Complete process task',
  description:
    'Complete a process task assigned to the authenticated user as a legitimate card action. Transition actions may update the card, create tasks or start subprocesses. Pass only added or changed input values keyed by process_card_actions or input_required keys; valid prefilled values are applied automatically when omitted, hidden values are ignored and unknown keys are rejected before writing. If additional branch-dependent inputs are required, returns input_required or input_invalid without writing. Writes the task completion and execution context values, then waits up to waitMs (default 5000, maximum 15000) for card executions and actions, including spawned subprocesses, to stabilize. accepted=true means the write succeeded: never repeat it, including when settled=false (settled=false only means the wait ended before stabilization). Validation failures return accepted=false with structured error. Never bypasses process transitions. ' +
    ProcessInputValueInstructions,
  inputSchema: ProcessCompleteTaskInputSchema,
  outputSchema: ProcessMutationOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false
  },
  execute: async (args, toolCtx: PlatformContext) => {
    const waitMs = normalizeWaitMs(args.waitMs)
    if (waitMs === undefined) {
      return processFailureResult('waitMs must be an integer between 0 and 15000.', 'invalid_wait_ms')
    }
    const cardId = args.cardId as Ref<Card>
    const taskId = args.taskId as Ref<ProcessToDo>
    const supplied = args.inputs ?? {}
    const actor = await resolveProcessActor(toolCtx)
    if (actor === undefined) {
      return processFailureResult('Current account was not found', 'account_not_found')
    }
    const cardDoc = await toolCtx.client.findOne(card.class.Card, { _id: cardId })
    if (cardDoc === undefined) {
      return processFailureResult('Card not found', 'card_not_found')
    }
    if (!actor.canParticipate) {
      return processFailureResult('Current account cannot complete process tasks.', 'permission_denied')
    }
    const todo = await toolCtx.client.findOne<ProcessToDo>(process.class.ProcessToDo, { _id: taskId })
    if (
      todo === undefined ||
      todo._class === process.class.ApproveRequest ||
      toolCtx.hierarchy.isDerived(todo._class, process.class.ApproveRequest)
    ) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process task is not available.')
    }
    if (todo.user !== actor.employee._id || todo.doneOn != null) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process task is not available.')
    }
    const execution = await toolCtx.client.findOne<Execution>(process.class.Execution, {
      _id: todo.execution,
      card: cardId,
      status: ExecutionStatus.Active
    })
    if (execution === undefined) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process task is not available.')
    }

    const plan = await planTaskCompletion(createPlannerContext(toolCtx, actor), execution, todo, supplied)
    if (!plan.ok) return inputFailureResult(plan)

    const now = Date.now()
    const todoUpdate: DocumentUpdate<ProcessToDo> = { doneOn: now }
    if (plan.contextToSave !== undefined && actor.isGuest) {
      const input = changedContextValues(execution.context, plan.contextToSave)
      if (Object.keys(input).length > 0) todoUpdate.input = input
    }
    const batch = toolCtx.client.apply(execution._id, processCompleteTaskToolId)
    batch.match(todo._class, { _id: todo._id, doneOn: null })
    batch.match(process.class.Execution, {
      _id: execution._id,
      card: cardId,
      status: ExecutionStatus.Active,
      currentState: execution.currentState,
      modifiedOn: execution.modifiedOn
    })
    if (!actor.isGuest && plan.contextToSave !== undefined) {
      await batch.update(execution, { context: plan.contextToSave })
    }
    await batch.update(todo, todoUpdate)
    const action: CompletedProcessAction = { id: todo._id, kind: 'task', executionId: execution._id }
    const expectedContext = !actor.isGuest && plan.contextToSave !== undefined ? plan.contextToSave : execution.context
    const baseline = await captureProcessObservableState(
      toolCtx.client,
      cardId,
      action,
      execution,
      expectedContext
    ).catch(() => undefined)
    const outcome = await commitProcessBatch(batch)
    if (outcome === 'rejected') {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process task changed before completion.')
    }
    if (outcome === 'unknown') return actionOutcomeUnknownResult(action, cardId)

    return toolOk(
      await finishAcceptedAction(toolCtx, actor, cardId, execution, expectedContext, waitMs, action, baseline)
    )
  }
})
