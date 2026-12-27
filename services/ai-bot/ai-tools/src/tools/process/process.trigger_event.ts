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
import type { Ref } from '@hcengineering/core'
import process, { type EventButton, type Execution, ExecutionStatus } from '@hcengineering/process'
import { Type } from 'typebox'
import { createPlannerContext, resolveProcessActor } from './actor'
import { getEventTransitions, planEventAction } from './input-planner'
import {
  actionNotAvailable,
  actionOutcomeUnknownResult,
  captureProcessObservableState,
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
import { processTriggerEventToolId } from './tool-ids'

export const ProcessTriggerEventInputSchema = Type.Object(
  {
    cardId: Type.String({ minLength: 1, description: 'Stable card identifier.' }),
    eventId: Type.String({ minLength: 1, description: 'Stable event button ID from process_card_actions.' }),
    inputs: Type.Optional(ProcessInputsMapSchema),
    waitMs: ProcessWaitMsSchema
  },
  { additionalProperties: false, description: 'Parameters for triggering a card process event button.' }
)

export const processTriggerEventTool = createTool({
  name: processTriggerEventToolId,
  title: 'Trigger process event',
  description:
    'Trigger an event button shown in the card header for the authenticated user, equivalent to clicking it in TraceX. Buttons requiring file attachments or without a matching OnEvent transition from the current state are unavailable; requireAttachments=false buttons act as Skip. Pass only added or changed inputs; valid prefilled values are applied automatically when omitted. Additional branch-dependent inputs return input_required or input_invalid without writing. Creates the process custom event and any transition context values, then waits up to waitMs (default 5000, maximum 15000) for card executions and actions to stabilize. accepted=true means the event was created: never repeat it, including when settled=false (settled=false only means the wait ended before stabilization). Validation failures return accepted=false with structured error. ' +
    ProcessInputValueInstructions,
  inputSchema: ProcessTriggerEventInputSchema,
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
    const eventId = args.eventId as Ref<EventButton>
    const supplied = args.inputs ?? {}
    const actor = await resolveProcessActor(toolCtx)
    if (actor === undefined) {
      return processFailureResult('Current account was not found', 'account_not_found')
    }
    const cardDoc = await toolCtx.client.findOne(card.class.Card, { _id: cardId })
    if (cardDoc === undefined) {
      return processFailureResult('Card not found', 'card_not_found')
    }
    if (actor.isGuest) {
      return processFailureResult('Guests cannot trigger process event buttons.', 'permission_denied')
    }
    const event = await toolCtx.client.findOne<EventButton>(process.class.EventButton, { _id: eventId })
    if (
      event === undefined ||
      event.card !== cardId ||
      (event.user !== undefined && event.user !== actor.employee._id)
    ) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process event is not available.')
    }
    if (event.requireAttachments === true) {
      return processFailureResult(
        'This event button requires file attachments and is unavailable through MCP.',
        'attachments_required'
      )
    }
    const execution = await toolCtx.client.findOne<Execution>(process.class.Execution, {
      _id: event.execution,
      card: cardId,
      status: ExecutionStatus.Active
    })
    if (execution === undefined) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process event is not available.')
    }

    const planner = createPlannerContext(toolCtx, actor)
    if (getEventTransitions(planner, execution, event.eventType).length === 0) {
      return await actionNotAvailable(
        toolCtx,
        actor,
        cardId,
        'The process event has no matching OnEvent transition from the execution current state.'
      )
    }
    const plan = await planEventAction(planner, execution, event, supplied)
    if (!plan.ok) return inputFailureResult(plan)

    const batch = toolCtx.client.apply(execution._id, processTriggerEventToolId)
    batch.match(event._class, { _id: event._id, card: cardId, execution: execution._id })
    batch.match(process.class.Execution, {
      _id: execution._id,
      card: cardId,
      status: ExecutionStatus.Active,
      currentState: execution.currentState,
      modifiedOn: execution.modifiedOn
    })
    if (plan.contextToSave !== undefined) {
      await batch.update(execution, { context: plan.contextToSave })
    }
    await batch.createDoc(process.class.ProcessCustomEvent, event.space, {
      execution: execution._id,
      eventType: event.eventType,
      card: cardId
    })
    const action: CompletedProcessAction = { id: event._id, kind: 'event', executionId: execution._id }
    const expectedContext = plan.contextToSave ?? execution.context
    const baseline = await captureProcessObservableState(
      toolCtx.client,
      cardId,
      action,
      execution,
      expectedContext
    ).catch(() => undefined)
    const outcome = await commitProcessBatch(batch)
    if (outcome === 'rejected') {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process event changed before it was triggered.')
    }
    if (outcome === 'unknown') return actionOutcomeUnknownResult(action, cardId)

    return toolOk(
      await finishAcceptedAction(toolCtx, actor, cardId, execution, expectedContext, waitMs, action, baseline)
    )
  }
})
