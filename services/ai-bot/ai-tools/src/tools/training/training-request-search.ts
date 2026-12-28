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
import { loadTraining, searchTrainingRequests } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingRequestSearchToolId } from './tool-ids'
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
  {
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    ownerId: Type.Optional(Type.String({ minLength: 1, description: 'Exact owner employee identifier filter.' })),
    canceled: Type.Optional(Type.Boolean({ description: 'Filter canceled or active assignments.' })),
    offset: Type.Optional(Type.Number({ minimum: 0, multipleOf: 1, description: 'Zero-based page offset.' })),
    limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200, multipleOf: 1, description: 'Maximum page size.' }))
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    items: Type.Array(RequestSchema),
    total: Type.Number({ minimum: 0, multipleOf: 1 }),
    nextOffset: Type.Union([Type.Number({ minimum: 0, multipleOf: 1 }), Type.Null()])
  },
  { additionalProperties: false }
)

export const trainingRequestSearchTool = createTool({
  name: trainingRequestSearchToolId,
  title: 'Search training assignments',
  description:
    'List organizer-accessible assignments for a training, including canceled assignments unless filtered. Does not expose learner-only assignments.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    return toolOk(await searchTrainingRequests(ctx, access, doc, args))
  }
})
