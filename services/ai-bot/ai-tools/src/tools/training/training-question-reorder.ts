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
import { findQuestions, loadTraining, orderQuestions, reorderTrainingQuestions } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingQuestionReorderToolId } from './tool-ids'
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
    questions: Type.Array(
      Type.Object(
        {
          id: Type.String({ minLength: 1, description: 'Document identifier.' }),
          expectedModifiedOn: Type.Number({
            minimum: 0,
            multipleOf: 1,
            description: 'Current document modifiedOn used as an optimistic concurrency version.'
          })
        },
        { additionalProperties: false }
      )
    )
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: 'Document identifier.' }) },
  { additionalProperties: false }
)

export const trainingQuestionReorderTool = createTool({
  name: trainingQuestionReorderToolId,
  title: 'Reorder training questions',
  description:
    'Set the complete displayed question order of an owned draft. Supply every question ID exactly once and each current question version.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    const items = await findQuestions(ctx, doc)
    const ordered = orderQuestions(
      items,
      args.questions.map((q) => q.id)
    )
    const expected = new Map(args.questions.map((q) => [q.id, q.expectedModifiedOn]))
    const tx = beginWrite(ctx, doc, args.expectedModifiedOn)
    const id = await reorderTrainingQuestions(tx, access, doc, ordered, {
      guard: (candidate) => {
        guardDocument(tx, candidate, expected.get(candidate._id as string) ?? candidate.modifiedOn)
      }
    })
    await commit(tx)
    return toolOk({ id })
  }
})
