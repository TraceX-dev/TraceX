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
import attachment from '@hcengineering/attachment'
import { loadTraining, requireView } from '@hcengineering/training-common'
import { Type, type Static } from 'typebox'
import { trainingGetToolId } from './tool-ids'
import { getAccess } from './access'
import { trainingDetails } from './operations'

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
const DetailsSchema = Type.Object(
  {
    ...SummarySchema.properties,
    descriptionHtml: Type.String(),
    passingScore: Type.Number(),
    releasedOn: Type.Union([Type.Number(), Type.Null()]),
    releasedBy: Type.Union([Type.String(), Type.Null()])
  },
  { additionalProperties: false }
)
export const InputSchema = Type.Object(
  { trainingId: Type.String({ minLength: 1, description: 'Training revision identifier.' }) },
  { additionalProperties: false }
)

export const OutputSchema = Type.Object(
  {
    training: DetailsSchema,
    attachments: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          name: Type.String(),
          type: Type.String(),
          size: Type.Number()
        },
        { additionalProperties: false }
      )
    )
  },
  { additionalProperties: false }
)

export const trainingGetTool = createTool({
  name: trainingGetToolId,
  title: 'Get training',
  description:
    'Read author-accessible training metadata, HTML description, attachment metadata and current modifiedOn. Does not return questions or trainee answers.',
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  execute: async (args: Static<typeof InputSchema>, ctx: PlatformContext) => {
    const doc = await loadTraining(ctx, args.trainingId)
    const access = await getAccess(ctx, doc.space)
    requireView(access, doc)
    const attachments = await ctx.client.findAll(attachment.class.Attachment, {
      attachedTo: doc._id,
      attachedToClass: doc._class,
      space: doc.space,
      collection: 'attachments'
    })
    return toolOk({
      training: trainingDetails(doc),
      attachments: attachments.map((a) => ({ id: a._id, name: a.name, type: a.type, size: a.size }))
    })
  }
})
