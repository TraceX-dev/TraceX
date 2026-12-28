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
import { listTrainingQuestions, loadTraining } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingQuestionListToolId } from './tool-ids'
import { getAccess } from './access'
import { QuestionContentSchema } from './training-question-schema'

export { QuestionContentSchema } from './training-question-schema'
export type { QuestionContent } from './training-question-schema'

export const InputSchema = Type.Object(
  { trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }) },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Type.String({ minLength: 1, description: 'Document identifier.' }),
          modifiedOn: Type.Number({ minimum: 0, multipleOf: 1 }),
          content: QuestionContentSchema
        },
        { additionalProperties: false }
      )
    ),
    trainingModifiedOn: Type.Number({ minimum: 0, multipleOf: 1 })
  },
  { additionalProperties: false }
)

export const trainingQuestionListTool = createTool({
  name: trainingQuestionListToolId,
  title: 'List training questions',
  description:
    'Read author questions and answer keys in displayed order. Requires explicit question access. Returns training and question versions for guarded editing.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    return toolOk(await listTrainingQuestions(ctx, access, doc))
  }
})
