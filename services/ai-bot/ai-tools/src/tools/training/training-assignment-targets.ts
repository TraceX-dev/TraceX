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
import { findAssignmentTargets, loadTraining } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingAssignmentTargetsToolId } from './tool-ids'
import { getAccess } from './access'

export const InputSchema = Type.Object(
  {
    trainingId: Type.Optional(Type.String({ minLength: 1, description: 'Optional training revision identifier.' })),
    query: Type.Optional(Type.String({ description: 'Case-insensitive text filter.' })),
    kind: Type.Optional(Type.Enum(['employee', 'role'], { description: 'Restrict targets to employees or roles.' })),
    offset: Type.Optional(Type.Number({ minimum: 0, multipleOf: 1, description: 'Zero-based page offset.' })),
    limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200, multipleOf: 1, description: 'Maximum page size.' }))
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          kind: Type.Enum(['employee', 'role']),
          name: Type.String()
        },
        { additionalProperties: false }
      )
    ),
    total: Type.Number({ minimum: 0, multipleOf: 1 }),
    nextOffset: Type.Union([Type.Number({ minimum: 0, multipleOf: 1 }), Type.Null()])
  },
  { additionalProperties: false }
)

export const trainingAssignmentTargetsTool = createTool({
  name: trainingAssignmentTargetsToolId,
  title: 'Find training assignment targets',
  description:
    'Find active employee and training-space role IDs for author/organizer assignments. Returns candidates; never selects an ambiguous name automatically.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = args.trainingId === undefined ? undefined : await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc?.space)
    return toolOk(
      await findAssignmentTargets(ctx, access, {
        doc,
        query: args.query,
        kind: args.kind,
        offset: args.offset,
        limit: args.limit
      })
    )
  }
})
