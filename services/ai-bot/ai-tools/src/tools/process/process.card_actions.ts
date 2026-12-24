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

import { type PlatformContext, createTool, toolFail, toolOk } from '@hcengineering/ai-core'
import card, { type Card } from '@hcengineering/card'
import type { Ref } from '@hcengineering/core'
import { Type } from 'typebox'
import { resolveProcessActor } from './actor'
import { ProcessCardSnapshotSchema, ProcessInputValueInstructions } from './schemas'
import { readSnapshot } from './mutation-helpers'
import { processCardActionsToolId } from './tool-ids'

export const ProcessCardActionsInputSchema = Type.Object(
  {
    cardId: Type.String({ minLength: 1, description: 'Stable card identifier from card tools.' })
  },
  { additionalProperties: false, description: 'Parameters for reading card process actions.' }
)

export const processCardActionsTool = createTool({
  name: processCardActionsToolId,
  title: 'Read card process actions',
  description:
    'Read active process executions and the actions the authenticated user can perform from the card header: complete assigned tasks, decide approval requests, trigger event buttons, and roll back executions with saved rollback history. Executions include parentId, isSubprocess and source for hierarchy. Actions include known inputs, including statically known transition inputs with branches metadata, prefilled flags and groupId/completionMode/eventType. Snapshot relations describe mutually exclusive task/approval groups, same-type event alternatives and actions sharing one execution. Diagnostics include resolved dependency documents and localized messages. Unavailable actions include attachment-only or unmatched event buttons; actions whose input planning failed include inputError. Never starts processes or changes execution state directly. ' +
    ProcessInputValueInstructions,
  inputSchema: ProcessCardActionsInputSchema,
  outputSchema: ProcessCardSnapshotSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true
  },
  execute: async (args, toolCtx: PlatformContext) => {
    const cardId = args.cardId as Ref<Card>
    const cardDoc = await toolCtx.client.findOne(card.class.Card, { _id: cardId })
    if (cardDoc === undefined) {
      return toolFail('Card not found', 'card_not_found')
    }
    const actor = await resolveProcessActor(toolCtx)
    if (actor === undefined) {
      return toolFail('Current account was not found', 'account_not_found')
    }
    return toolOk(await readSnapshot(toolCtx, actor, cardId))
  }
})
