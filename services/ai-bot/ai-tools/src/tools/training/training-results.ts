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
import { getTrainingResults, loadTraining } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingResultsToolId } from './tool-ids'
import { getAccess } from './access'

const PageSchema = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          requestId: Type.String(),
          traineeId: Type.String(),
          state: Type.Enum(['pending', 'draft', 'failed', 'passed']),
          canceled: Type.Boolean(),
          overdue: Type.Boolean(),
          attempts: Type.Array(
            Type.Object(
              {
                id: Type.String(),
                sequence: Type.Number(),
                state: Type.Enum(['draft', 'failed', 'passed']),
                score: Type.Union([Type.Number(), Type.Null()]),
                submittedOn: Type.Union([Type.Number(), Type.Null()])
              },
              { additionalProperties: false }
            )
          )
        },
        { additionalProperties: false }
      )
    ),
    total: Type.Number({ minimum: 0, multipleOf: 1 }),
    nextOffset: Type.Union([Type.Number({ minimum: 0, multipleOf: 1 }), Type.Null()])
  },
  { additionalProperties: false }
)
export const InputSchema = Type.Object(
  {
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    requestId: Type.Optional(Type.String({ minLength: 1, description: 'Optional training assignment identifier.' })),
    traineeId: Type.Optional(Type.String({ minLength: 1, description: 'Optional employee identifier filter.' })),
    offset: Type.Optional(Type.Number({ minimum: 0, multipleOf: 1, description: 'Zero-based page offset.' })),
    limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200, multipleOf: 1, description: 'Maximum page size.' }))
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    ...PageSchema.properties,
    summary: Type.Object(
      {
        assigned: Type.Number({ minimum: 0, multipleOf: 1 }),
        pending: Type.Number({ minimum: 0, multipleOf: 1 }),
        draft: Type.Number({ minimum: 0, multipleOf: 1 }),
        failed: Type.Number({ minimum: 0, multipleOf: 1 }),
        passed: Type.Number({ minimum: 0, multipleOf: 1 }),
        canceled: Type.Number({ minimum: 0, multipleOf: 1 }),
        overdue: Type.Number({ minimum: 0, multipleOf: 1 })
      },
      { additionalProperties: false }
    )
  },
  { additionalProperties: false }
)

export const trainingResultsTool = createTool({
  name: trainingResultsToolId,
  title: 'Read training results',
  description:
    'Read organizer-authorized assignment summaries and paginated employee results. Without permission to view others results, only assignments owned by the current employee are included, even for a training owner. Never returns answer contents or modifies attempts.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    return toolOk(await getTrainingResults(ctx, access, doc, args))
  }
})
