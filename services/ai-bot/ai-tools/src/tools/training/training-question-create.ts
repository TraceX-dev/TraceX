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
import { createTrainingQuestion, loadTraining, type QuestionContent } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingQuestionCreateToolId } from './tool-ids'
import { getAccess } from './access'
import { beginWrite, commit } from './operations'
import { QuestionContentSchema } from './training-question-schema'

export { QuestionContentSchema } from './training-question-schema'
export type { QuestionContent } from './training-question-schema'

export const InputSchema = Type.Object(
  {
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    expectedModifiedOn: Type.Number({
      minimum: 0,
      multipleOf: 1,
      description: 'Current document modifiedOn used as an optimistic concurrency version.'
    }),
    content: QuestionContentSchema
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: 'Document identifier.' }) },
  { additionalProperties: false }
)

export const trainingQuestionCreateTool = createTool({
  name: trainingQuestionCreateToolId,
  title: 'Create training question',
  description:
    'Append an assessment question to an owned draft. Options and correct-answer indices are zero-based; ordering gives option indices in correct sequence. Never records a trainee answer.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    const tx = beginWrite(ctx, doc, args.expectedModifiedOn)
    const id = await createTrainingQuestion(ctx, tx, access, doc, args.content as QuestionContent)
    await commit(tx)
    return toolOk({ id })
  }
})
