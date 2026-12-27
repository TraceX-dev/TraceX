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
import { deleteTrainingQuestion, findQuestions, loadTraining, requireCondition } from '@hcengineering/training-common'
import { type Question } from '@hcengineering/questions'
import { Type, type Static } from 'typebox'
import { trainingQuestionDeleteToolId } from './tool-ids'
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
    questionId: Type.String({ minLength: 1, description: 'Training question identifier from training_question_list.' }),
    expectedQuestionModifiedOn: Type.Number({
      minimum: 0,
      multipleOf: 1,
      description: 'Current question modifiedOn from training_question_list.'
    })
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: 'Document identifier.' }) },
  { additionalProperties: false }
)

export const trainingQuestionDeleteTool = createTool({
  name: trainingQuestionDeleteToolId,
  title: 'Delete training question',
  description: 'Remove one question from an owned draft. Requires current training and question versions.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    const items = await findQuestions(ctx, doc)
    const question: Question<unknown> | undefined = items.find((q) => q._id === args.questionId)
    requireCondition(question !== undefined, 'Question not found in this training', 'not_found')
    const tx = beginWrite(ctx, doc, args.expectedModifiedOn)
    const id = await deleteTrainingQuestion(tx, access, doc, question, {
      guard: (candidate) => {
        guardDocument(tx, candidate, args.expectedQuestionModifiedOn)
      }
    })
    await commit(tx)
    return toolOk({ id })
  }
})
