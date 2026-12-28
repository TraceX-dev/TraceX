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
import { createTraining, nextTrainingCode } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingCreateToolId } from './tool-ids'
import { getAccess } from './access'
import { commit } from './operations'
import { htmlToCollaborativeMarkup } from '../shared/collaborative-content'

export const InputSchema = Type.Object(
  {
    title: Type.String({ minLength: 1, description: 'Training or question title.' }),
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

export const trainingCreateTool = createTool({
  name: trainingCreateToolId,
  title: 'Create training draft',
  description:
    'Create a training draft owned by the current employee. Does not publish. Not safe to blindly retry after an unknown result.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const access = await getAccess(ctx)
    const code = await nextTrainingCode(ctx)
    const tx = ctx.client.apply(`training-tools:${access.space._id}:${code}`)
    const id = await createTraining(
      ctx,
      access,
      tx,
      {
        title: args.title,
        description: await htmlToCollaborativeMarkup(ctx, args.descriptionHtml ?? ''),
        passingScore: args.passingScore ?? 100
      },
      { code }
    )
    await commit(tx)
    return toolOk({ id })
  }
})
