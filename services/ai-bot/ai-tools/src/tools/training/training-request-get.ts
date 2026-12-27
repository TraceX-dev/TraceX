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
import {
  canViewTrainingRequest,
  loadRequest,
  loadTraining,
  requestDetails,
  requireCondition
} from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingRequestGetToolId } from './tool-ids'
import { getAccess } from './access'

const RequestSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, description: 'Document identifier.' }),
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    ownerId: Type.String({ minLength: 1 }),
    traineeIds: Type.Array(Type.String({ minLength: 1 })),
    dueDate: Type.Union([Type.String(), Type.Null()]),
    maxAttempts: Type.Union([Type.Number(), Type.Null()]),
    canceledOn: Type.Union([Type.Number(), Type.Null()]),
    canceledBy: Type.Union([Type.String(), Type.Null()]),
    modifiedOn: Type.Number({ minimum: 0, multipleOf: 1 })
  },
  { additionalProperties: false }
)
export const InputSchema = Type.Object(
  { requestId: Type.String({ minLength: 1, description: 'Training assignment identifier.' }) },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object({ request: RequestSchema }, { additionalProperties: false })

export const trainingRequestGetTool = createTool({
  name: trainingRequestGetToolId,
  title: 'Get training assignment',
  description:
    'Read organizer-accessible assignment metadata and its version. Does not return trainee answer contents.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const request = await loadRequest(ctx, args.requestId)
    const doc = await loadTraining(ctx, request.attachedTo)
    const access = await getAccess(ctx, doc.space)
    requireCondition(canViewTrainingRequest(access, request), 'Organizer access to this assignment is required')
    return toolOk({ request: requestDetails(request) })
  }
})
