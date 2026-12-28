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
import { searchTrainings } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingSearchToolId } from './tool-ids'
import { getAccess } from './access'

const SummarySchema = Type.Object(
  {
    id: Type.String({ minLength: 1, description: 'Document identifier.' }),
    title: Type.String(),
    code: Type.String({ minLength: 1 }),
    revision: Type.Number({ minimum: 0, multipleOf: 1 }),
    state: Type.Enum(['draft', 'released', 'archived']),
    ownerId: Type.String({ minLength: 1 }),
    authorId: Type.String({ minLength: 1 }),
    modifiedOn: Type.Number({ minimum: 0, multipleOf: 1 })
  },
  { additionalProperties: false }
)
export const InputSchema = Type.Object(
  {
    query: Type.Optional(Type.String({ description: 'Case-insensitive text filter.' })),
    code: Type.Optional(Type.String({ minLength: 1, description: 'Exact training code filter.' })),
    ownerId: Type.Optional(Type.String({ minLength: 1, description: 'Exact owner employee identifier filter.' })),
    state: Type.Optional(Type.Enum(['draft', 'released', 'archived'], { description: 'Training state filter.' })),
    offset: Type.Optional(Type.Number({ minimum: 0, multipleOf: 1, description: 'Zero-based page offset.' })),
    limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200, multipleOf: 1, description: 'Maximum page size.' }))
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    items: Type.Array(SummarySchema),
    total: Type.Number({ minimum: 0, multipleOf: 1 }),
    nextOffset: Type.Union([Type.Number({ minimum: 0, multipleOf: 1 }), Type.Null()])
  },
  { additionalProperties: false }
)

export const trainingSearchTool = createTool({
  name: trainingSearchToolId,
  title: 'Search trainings',
  description:
    'Search author-accessible training revisions. Defaults to draft and released; archived revisions require an explicit state filter. Use a concrete revision ID for changes.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const access = await getAccess(ctx)
    return toolOk(await searchTrainings(ctx, access, args))
  }
})
