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
import process, { type Execution, ExecutionStatus } from '@hcengineering/process'
import { Type } from 'typebox'
import { resolveProcessActor } from './actor'
import {
  actionNotAvailable,
  actionOutcomeUnknownResult,
  captureProcessObservableState,
  commitProcessBatch,
  finishAcceptedAction,
  normalizeWaitMs,
  processFailureResult,
  type CompletedProcessAction
} from './mutation-helpers'
import { ProcessMutationOutputSchema, ProcessWaitMsSchema } from './schemas'
import { processRollbackToolId } from './tool-ids'

export const ProcessRollbackInputSchema = Type.Object(
  {
    cardId: Type.String({ minLength: 1, description: 'Stable card identifier.' }),
    executionId: Type.String({ minLength: 1, description: 'Stable execution ID from process_card_actions.' }),
    waitMs: ProcessWaitMsSchema
  },
  { additionalProperties: false, description: 'Parameters for rolling back an active process execution.' }
)

export const processRollbackTool = createTool({
  name: processRollbackToolId,
  title: 'Rollback process execution',
  description:
    'Roll back an active process execution shown with a Rollback button in the card header for the authenticated user, equivalent to clicking Rollback in TraceX. Requires saved rollback history. Creates the rollback custom event, then waits up to waitMs (default 5000, maximum 15000) for card executions and actions to stabilize. accepted=true means the rollback event was created: never repeat it, including when settled=false (settled=false only means the wait ended before stabilization). Validation failures return accepted=false with structured error.',
  inputSchema: ProcessRollbackInputSchema,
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
    const executionId = args.executionId as Ref<Execution>
    const actor = await resolveProcessActor(toolCtx)
    if (actor === undefined) {
      return processFailureResult('Current account was not found', 'account_not_found')
    }
    const cardDoc = await toolCtx.client.findOne(card.class.Card, { _id: cardId })
    if (cardDoc === undefined) {
      return processFailureResult('Card not found', 'card_not_found')
    }
    if (actor.isGuest) {
      return processFailureResult('Guests cannot roll back process executions.', 'permission_denied')
    }
    const execution = await toolCtx.client.findOne<Execution>(process.class.Execution, {
      _id: executionId,
      card: cardId,
      status: ExecutionStatus.Active
    })
    if (execution === undefined || (execution.rollback?.length ?? 0) === 0) {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process rollback is not available.')
    }

    const batch = toolCtx.client.apply(execution._id, processRollbackToolId)
    batch.match(process.class.Execution, {
      _id: execution._id,
      card: cardId,
      status: ExecutionStatus.Active,
      currentState: execution.currentState,
      modifiedOn: execution.modifiedOn
    })
    await batch.createDoc(process.class.ProcessCustomEvent, execution.space, {
      execution: execution._id,
      eventType: 'rollback',
      card: cardId
    })
    const action: CompletedProcessAction = { id: execution._id, kind: 'rollback', executionId: execution._id }
    const baseline = await captureProcessObservableState(toolCtx.client, cardId, action, execution, undefined).catch(
      () => undefined
    )
    const outcome = await commitProcessBatch(batch)
    if (outcome === 'rejected') {
      return await actionNotAvailable(toolCtx, actor, cardId, 'The process execution changed before rollback.')
    }
    if (outcome === 'unknown') return actionOutcomeUnknownResult(action, cardId)

    return toolOk(await finishAcceptedAction(toolCtx, actor, cardId, execution, undefined, waitMs, action, baseline))
  }
})
