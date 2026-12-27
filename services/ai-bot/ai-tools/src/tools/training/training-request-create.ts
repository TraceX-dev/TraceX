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
import { createTrainingRequest, loadTraining } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingRequestCreateToolId } from './tool-ids'
import { getAccess } from './access'
import { beginWrite, commit, guardDocument } from './operations'

export const InputSchema = Type.Object(
  {
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    expectedModifiedOn: Type.Number({
      minimum: 0,
      multipleOf: 1,
      description: 'Current document modifiedOn used as an optimistic concurrency version.'
    }),
    traineeIds: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        uniqueItems: true,
        description: 'Explicit active employee identifiers to assign.'
      })
    ),
    roleIds: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        uniqueItems: true,
        description: 'Training-space role identifiers expanded to current active employees.'
      })
    ),
    dueDate: Type.Optional(Type.Union([Type.String({ description: 'ISO date-time with timezone.' }), Type.Null()])),
    maxAttempts: Type.Optional(
      Type.Union([Type.Number({ minimum: 1, multipleOf: 1, description: 'Maximum number of attempts.' }), Type.Null()])
    )
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: 'Document identifier.' }) },
  { additionalProperties: false }
)

export const trainingRequestCreateTool = createTool({
  name: trainingRequestCreateToolId,
  title: 'Create training assignment',
  description:
    'Assign a published training to explicit employee IDs and/or roles expanded to a snapshot now. Optional dueDate is an ISO date-time with timezone; null means no deadline. Null maxAttempts means unlimited. Not safe to blindly retry.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    const tx = beginWrite(ctx, doc, args.expectedModifiedOn)
    guardDocument(tx, access.space)
    const id = await createTrainingRequest(
      ctx,
      tx,
      access,
      doc,
      {
        traineeIds: args.traineeIds,
        roleIds: args.roleIds,
        dueDate: args.dueDate,
        maxAttempts: args.maxAttempts
      },
      {
        guard: (candidate) => {
          guardDocument(tx, candidate, args.expectedModifiedOn)
        }
      }
    )
    await commit(tx)
    return toolOk({ id })
  }
})
