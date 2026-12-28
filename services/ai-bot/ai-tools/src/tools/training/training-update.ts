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
import { loadTraining, updateTraining } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingUpdateToolId } from './tool-ids'
import { getAccess } from './access'
import { beginWrite, commit } from './operations'
import { htmlToCollaborativeMarkup } from '../shared/collaborative-content'

export const InputSchema = Type.Object(
  {
    trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }),
    expectedModifiedOn: Type.Number({
      minimum: 0,
      multipleOf: 1,
      description: 'Current document modifiedOn used as an optimistic concurrency version.'
    }),
    title: Type.Optional(Type.String({ minLength: 1 })),
    descriptionHtml: Type.Optional(
      Type.String({
        description:
          'Training description as HTML; omitted keeps the current description. Create a mention with ' +
          '<span data-type="reference" data-id="..." data-objectclass="..."></span> targeting an accessible ' +
          'Person, Employee, or Organization; the server resolves and fills the label.'
      })
    ),
    passingScore: Type.Optional(
      Type.Number({
        minimum: 0,
        maximum: 100,
        multipleOf: 1,
        description: 'Passing score percentage for the training.'
      })
    )
  },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: 'Document identifier.' }) },
  { additionalProperties: false }
)

export const trainingUpdateTool = createTool({
  name: trainingUpdateToolId,
  title: 'Update training draft',
  description:
    'Update title, HTML description or passing score of an owned draft. Supply modifiedOn from training_get. Does not publish.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    const tx = beginWrite(ctx, doc, args.expectedModifiedOn)
    const id = await updateTraining(tx, access, doc, {
      title: args.title,
      description:
        args.descriptionHtml === undefined ? undefined : await htmlToCollaborativeMarkup(ctx, args.descriptionHtml),
      passingScore: args.passingScore
    })
    await commit(tx)
    return toolOk({ id })
  }
})
