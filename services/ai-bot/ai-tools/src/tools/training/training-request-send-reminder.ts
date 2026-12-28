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
import { loadRequest, loadTraining, sendTrainingRequestReminder } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingRequestSendReminderToolId } from './tool-ids'
import { getAccess } from './access'
import { beginWrite, commit, guardDocument } from './operations'

export const InputSchema = Type.Object(
  {
    requestId: Type.String({ minLength: 1, description: 'Training assignment identifier.' }),
    expectedModifiedOn: Type.Number({
      minimum: 0,
      multipleOf: 1,
      description: 'Current document modifiedOn used as an optimistic concurrency version.'
    })
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    id: Type.String(),
    recipientCount: Type.Number({ minimum: 0, multipleOf: 1 }),
    queued: Type.Boolean()
  },
  { additionalProperties: false }
)

export const trainingRequestSendReminderTool = createTool({
  name: trainingRequestSendReminderToolId,
  title: 'Send training assignment reminder',
  description:
    'Queue the existing platform reminder for recipients without a passed attempt. Requires an active assignment and organizer reminder permission. Repeating this call may send another reminder.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const request = await loadRequest(ctx, args.requestId)
    const doc = await loadTraining(ctx, request.attachedTo)
    const access = await getAccess(ctx, doc.space)
    const tx = beginWrite(ctx, doc, doc.modifiedOn)
    const result = await sendTrainingRequestReminder(ctx, tx, access, request, {
      guard: (candidate) => {
        guardDocument(tx, candidate, args.expectedModifiedOn)
      }
    })
    if (result.queued) await commit(tx)
    return toolOk(result)
  }
})
