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
import card, { type Card, type CardSpace, type Tag } from '@hcengineering/card'
import { type Ref, type TxOperations } from '@hcengineering/core'
import { Type, type Static } from 'typebox'
import { CollaborativeFieldsSchema, getCollaborativeFields } from '../shared/collaborative-document'
import { cardCreateToolId, cardGetToolId, cardSearchToolId } from './tool-ids'
import { attributesForOwner } from './utils'
import {
  buildCardVersionMetadata,
  CardVersionMetadataSchema,
  CardVersionSelectorSchema,
  resolveCardVersion
} from './versioning'
import {
  AttributeSchema,
  buildAttribute,
  buildClassSummary,
  buildSpaceSummary,
  ClassSummarySchema,
  readCardContentHtml,
  SpaceSummarySchema
} from '../shared'

export const GetCardInputSchema = Type.Object(
  {
    cardId: Type.String({
      description: `Stable card identifier returned by ${cardSearchToolId} or ${cardCreateToolId}.`
    }),
    version: Type.Optional(CardVersionSelectorSchema)
  },
  {
    description: 'Parameters for loading a card.'
  }
)

type GetCardArgs = Static<typeof GetCardInputSchema>

const GetCardOutputTagSchema = Type.Union(
  [
    Type.With(ClassSummarySchema, {
      description: 'Card tag summary.'
    }),
    Type.Object(
      {
        attributes: Type.Array(AttributeSchema, {
          description:
            'Attribute values owned by this active tag mixin. Collaborative attributes are omitted; exposed collaborative content is HTML.'
        })
      },
      {
        description: 'Active tag attribute values.'
      }
    )
  ],
  {
    description: 'Active tag mixin on the card.'
  }
)

const GetCardOutputSchema = Type.Object(
  {
    collaborativeFields: CollaborativeFieldsSchema,
    id: Type.String({
      description: 'Stable card identifier.'
    }),
    masterTag: Type.With(ClassSummarySchema, {
      description: 'Card master tag summary.'
    }),
    title: Type.String({
      description: 'Card title.'
    }),
    content: Type.String({
      description: 'Card collaborative content as HTML.'
    }),
    space: Type.With(SpaceSummarySchema, {
      description: 'Card space summary.'
    }),
    parent: Type.Optional(
      Type.Union(
        [Type.String({ description: 'Parent card identifier.' }), Type.Null({ description: 'No parent card is set.' })],
        {
          description: 'Parent card identifier, null, or omitted when no parent is set.'
        }
      )
    ),
    readonly: Type.Optional(
      Type.Boolean({
        description: 'Whether the card is readonly.'
      })
    ),
    version: CardVersionMetadataSchema,
    tags: Type.Array(GetCardOutputTagSchema, {
      description: 'Active tag mixins on the card.'
    }),
    attributes: Type.Array(AttributeSchema, {
      description:
        'Master tag attribute values on the card. Collaborative attributes are omitted; card content is returned as top-level HTML content.'
    })
  },
  {
    description: 'Card details with top-level HTML collaborative content, master attributes, and active tag attributes.'
  }
)

export const cardGetTool = createTool({
  name: cardGetToolId,
  title: 'Get card',
  description:
    'Get a card with top-level HTML collaborative content and compact attribute values. ' +
    'Omit version to read the exact card identifier. Use version latest, effective or a positive integer to ' +
    'select a version within the visible card series.',
  inputSchema: GetCardInputSchema,
  outputSchema: GetCardOutputSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true
  },
  execute: async (args: GetCardArgs, toolCtx: PlatformContext) => {
    const { client, hierarchy } = toolCtx
    const doc = await client.findOne(card.class.Card, { _id: args.cardId as Ref<Card> })
    if (doc === undefined) {
      return toolFail('Card not found', 'card_not_found')
    }

    let selected = doc
    if (args.version !== undefined) {
      const resolved = await resolveCardVersion(client, doc, args.version)
      if (resolved === undefined) {
        return toolFail(
          args.version === 'effective'
            ? 'No effective version is visible for this card'
            : `Card version ${String(args.version)} is not visible`,
          args.version === 'effective' ? 'effective_version_not_found' : 'card_version_not_found'
        )
      }
      selected = resolved
    }

    const tags = await getActiveTags(client, selected)
    const space = await client.findOne(card.class.CardSpace, { _id: selected.space as Ref<CardSpace> })
    const attributes = await Promise.all(
      attributesForOwner(toolCtx, selected._class, false, true).map((attr) => buildAttribute(toolCtx, selected, attr))
    )

    const result = {
      id: selected._id,
      masterTag: await buildClassSummary(hierarchy, selected._class),
      title: selected.title,
      content: await readCardContentHtml(toolCtx, selected),
      collaborativeFields: await getCollaborativeFields(toolCtx, selected),
      space: buildSpaceSummary(selected.space, space),
      parent: selected.parent,
      readonly: selected.readonly,
      version: buildCardVersionMetadata(selected),
      tags: await Promise.all(
        tags.map(async (tag) => ({
          ...(await buildClassSummary(hierarchy, tag._id)),
          attributes: await Promise.all(
            attributesForOwner(toolCtx, tag._id, false, true).map((attr) => buildAttribute(toolCtx, selected, attr))
          )
        }))
      ),
      attributes
    }

    return toolOk(result)
  }
})

async function getActiveTags (client: TxOperations, doc: Card): Promise<Tag[]> {
  const hierarchy = client.getHierarchy()
  const tags = await client.findAll(card.class.Tag, {})
  return tags.filter((tag) => hierarchy.hasMixin(doc, tag._id))
}
