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
import process, { type ApproveRequest, type Execution, ExecutionStatus } from '@hcengineering/process'
import { Type } from 'typebox'
import { createPlannerContext, resolveProcessActor } from './actor'
import { planApprovalDecision } from './input-planner'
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
import { processDecideApprovalToolId } from './tool-ids'

export const ProcessDecideApprovalInputSchema = Type.Object(
  {
    cardId: Type.String({ minLength: 1, description: 'Stable card identifier.' }),
    approvalId: Type.String({ minLength: 1, description: 'Stable approval request ID from process_card_actions.' }),
    decision: Type.Enum(['approve', 'reject'], { description: 'Approval decision.' }),
    reason: Type.Optional(
      Type.String({ description: 'Rejection reason. Required and non-empty for reject; not accepted for approve.' })
    ),
    inputs: Type.Optional(ProcessInputsMapSchema),
    waitMs: ProcessWaitMsSchema
  },
  { additionalProperties: false, description: 'Parameters for deciding an approval request.' }
)

export const processDecideApprovalTool = createTool({
  name: processDecideApprovalToolId,
  title: 'Decide approval request',
  description:
    'Approve or reject a process approval request assigned to the authenticated user. Reject requires a non-empty reason; approve does not accept a reason. Pass only added or changed transition input values; valid prefilled values are applied automatically when omitted. Additional branch-dependent inputs return input_required or input_invalid without writing. Writes the request decision and transition context values, then waits up to waitMs (default 5000, maximum 15000) for card executions and actions to stabilize. accepted=true means the decision succeeded: never repeat it, including when settled=false (settled=false only means the wait ended before stabilization). Validation failures return accepted=false with structured error. ' +
    ProcessInputValueInstructions,
  inputSchema: ProcessDecideApprovalInputSchema,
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
    const approved = args.decision === 'approve'
    if (approved && args.reason !== undefined) {
      return processFailureResult('Approve does not accept a rejection reason.', 'input_invalid', {
        details: {
          invalid: [
            {
              key: 'reason',
              reason: 'not_requested',
              message: 'Only reject accepts a rejection reason.'
            }
          ]
        }
      })
    }
    if (!approved && (typeof args.reason !== 'string' || args.reason.trim() === '')) {
      return processFailureResult('Reject requires a non-empty rejection reason.', 'input_invalid', {
        details: {
          invalid: [
            {
              key: 'reason',
              reason: 'required_value_missing',
              message: 'Required value must not be empty.'
            }
          ]
        }
      })
    }

    const cardId = args.cardId as Ref<Card>
    const approvalId = args.approvalId as Ref<ApproveRequest>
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
      return processFailureResult('Current account cannot decide process approvals.', 'permission_denied')
    }
    const todo = await toolCtx.client.findOne<ApproveRequest>(process.class.ApproveRequest, { _id: approvalId })
    if (todo === undefined || todo.user !== actor.employee._id || todo.doneOn != null) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The approval request is not available.')
    }
    const execution = await toolCtx.client.findOne<Execution>(process.class.Execution, {
      _id: todo.execution,
      card: cardId,
      status: ExecutionStatus.Active
    })
    if (execution === undefined) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The approval request is not available.')
    }

    const plan = await planApprovalDecision(createPlannerContext(toolCtx, actor), execution, todo, approved, supplied)
    if (!plan.ok) return inputFailureResult(plan)

    const now = Date.now()
    const todoUpdate: DocumentUpdate<ApproveRequest> = {
      doneOn: now,
      approved,
      ...(approved ? {} : { reason: args.reason })
    }
    if (plan.contextToSave !== undefined && actor.isGuest) {
      const input = changedContextValues(execution.context, plan.contextToSave)
      if (Object.keys(input).length > 0) todoUpdate.input = input
    }
    const batch = toolCtx.client.apply(execution._id, processDecideApprovalToolId)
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
    const action: CompletedProcessAction = { id: todo._id, kind: 'approval', executionId: execution._id }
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
      return await actionNotAvailable(toolCtx, actor, cardId, 'The approval request changed before the decision.')
    }
    if (outcome === 'unknown') return actionOutcomeUnknownResult(action, cardId)

    return toolOk(
      await finishAcceptedAction(toolCtx, actor, cardId, execution, expectedContext, waitMs, action, baseline)
    )
  }
})
