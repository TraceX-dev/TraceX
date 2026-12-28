//
// Copyright © 2026 TraceX.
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

import { type PlatformContext, createTool, toolFail, toolOk } from '@hcengineering/ai-core'
import card, { type Card, type MasterTag, type Tag } from '@hcengineering/card'
import core, { Hierarchy, type Class, type Data, type Doc, type Ref } from '@hcengineering/core'
import { Type, type Static } from 'typebox'
import {
  cardCreateToolId,
  cardGetToolId,
  cardMasterTagDetailsToolId,
  cardSearchToolId,
  cardUpdateToolId
} from './tool-ids'
import { AttributeUpdateSchema, MentionError, cardAttributeValueInstructions, updateCardContentHtml } from '../shared'
import { prepareCardAttributes } from './attribute-values'

const TagUpdateSchema = Type.Object(
  {
    id: Type.String({
      description: `Stable tag identifier returned by ${cardMasterTagDetailsToolId}.`
    }),
    attributes: Type.Optional(
      Type.Array(AttributeUpdateSchema, {
        description:
          'Tag attribute updates. If the tag is not active, it will be added with these values. Collaborative attributes are not accepted here; exposed collaborative content values are HTML.'
      })
    )
  },
  {
    description: 'Tag mixin add, update, or remove operation.'
  }
)

export const UpdateCardInputSchema = Type.Object(
  {
    cardId: Type.String({
      description: `Stable card identifier returned by ${cardSearchToolId} or ${cardCreateToolId}.`
    }),
    title: Type.Optional(
      Type.String({
        description: 'New card title.'
      })
    ),
    content: Type.Optional(
      Type.String({
        description:
          'New card collaborative content as HTML. Create a mention with ' +
          '<span data-type="reference" data-id="..." data-objectclass="..."></span> targeting an accessible ' +
          'Person, Employee, or Organization; the server resolves and fills the label. @here, @everyone, ' +
          'and other target classes are rejected.'
      })
    ),
    attributes: Type.Optional(
      Type.Array(AttributeUpdateSchema, {
        description:
          `Master attribute updates. Use keys from the attributes returned by ${cardMasterTagDetailsToolId}. ` +
          'Use top-level content for card content HTML.'
      })
    ),
    tags: Type.Optional(
      Type.Array(TagUpdateSchema, {
        description: 'Tag mixin operations and tag attribute updates.'
      })
    )
  },
  {
    description: 'Parameters for updating a card.'
  }
)

export const UpdateCardOutputSchema = Type.Object(
  {
    id: Type.Optional(
      Type.String({
        description: 'Updated card identifier.'
      })
    ),
    updated: Type.Optional(
      Type.Boolean({
        description: 'Whether the card update completed successfully.'
      })
    ),
    cardId: Type.Optional(
      Type.String({
        description: 'Card identifier related to an error response.'
      })
    ),
    error: Type.Optional(
      Type.String({
        description: 'Machine-readable error code when the update could not be applied.'
      })
    ),
    message: Type.Optional(
      Type.String({
        description: 'Human-readable error details.'
      })
    )
  },
  {
    description: 'Card update result.'
  }
)

type UpdateCardInput = Static<typeof UpdateCardInputSchema>

export const cardUpdateTool = createTool({
  name: cardUpdateToolId,
  title: 'Update card',
  description:
    'Update a card. Use top-level title for the card title and top-level content for collaborative content as HTML. ' +
    'Master attributes go to attributes and tag mixin fields go to tags[].attributes. ' +
    `Use ${cardGetToolId} to obtain the card's masterTag.id when needed. ` +
    'To clear an attribute, pass null only if its metadata has nullable: true. ' +
    cardAttributeValueInstructions,
  inputSchema: UpdateCardInputSchema,
  outputSchema: UpdateCardOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false
  },
  execute: async (args: UpdateCardInput, toolCtx: PlatformContext) => {
    const { client, hierarchy } = toolCtx
    const cardId = args.cardId as Ref<Card>

    const doc = await toolCtx.client.findOne(card.class.Card, { _id: cardId })
    if (doc === undefined) {
      return toolFail(`Card not found: ${cardId}`, 'card_not_found')
    }

    if (doc.readonly === true || doc.isLatest === false) {
      return toolFail('Card is readonly', 'readonly_card')
    }

    const update: Partial<Data<Card>> = {}

    if (typeof args.title === 'string') {
      update.title = args.title
    }

    const allAttributes = hierarchy.getAllAttributes(doc._class, core.class.Doc)
    const prepared = await prepareCardAttributes(toolCtx, allAttributes, args.attributes ?? [], 'attribute_not_found')
    if (!prepared.ok) return prepared
    Object.assign(update, prepared.output)

    const ancestors = hierarchy.getAncestors(doc._class)
    const tagUpdates: Array<[Ref<Tag>, Record<string, unknown>]> = []
    for (const tag of args.tags ?? []) {
      const tagId = tag.id as Ref<Tag>
      if (!isPossibleMixin(hierarchy, doc._class, ancestors, tagId)) {
        return toolFail(`Tag ${tagId} is not applicable to master tag ${doc._class}`, 'invalid_tag')
      }
      const attributes = hierarchy.getOwnAttributes(tagId)
      const prepared = await prepareCardAttributes(
        toolCtx,
        attributes,
        tag.attributes ?? [],
        'attribute_not_found',
        tagId
      )
      if (!prepared.ok) return prepared
      if (Object.keys(prepared.output).length > 0) tagUpdates.push([tagId, prepared.output])
    }

    if (typeof args.content === 'string') {
      try {
        const contentRef = await updateCardContentHtml(toolCtx, doc, args.content)
        if (contentRef !== undefined) {
          update.content = contentRef
        }
      } catch (error: unknown) {
        if (error instanceof MentionError) return toolFail(error.message, error.code)
        return toolFail('Could not update card collaborative content', 'collaborative_content_failed')
      }
    }

    await client.diffUpdate(doc, update)

    for (const [tagId, data] of tagUpdates) {
      if (hierarchy.hasMixin(doc, tagId)) {
        await client.updateMixin(doc._id, doc._class, doc.space, tagId, data)
      } else {
        await client.createMixin(doc._id, doc._class, doc.space, tagId, data)
      }
    }

    return toolOk({ id: cardId, updated: true })
  }
})

function isPossibleMixin (
  hierarchy: Hierarchy,
  masterTagId: Ref<MasterTag>,
  ancestors: Array<Ref<Class<Doc>>>,
  tagId: Ref<Tag>
): boolean {
  try {
    const base = hierarchy.getBaseClass(tagId)
    return masterTagId === base || ancestors.includes(base)
  } catch {
    return false
  }
}
