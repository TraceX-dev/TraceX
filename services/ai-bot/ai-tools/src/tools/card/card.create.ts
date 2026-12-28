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
import card, { type Card, type CardSpace, type MasterTag, type Tag } from '@hcengineering/card'
import core, {
  fillDefaults,
  generateId,
  isAttributeVisible,
  MarkupBlobRef,
  type AnyAttribute,
  type Class,
  type Data,
  type Doc,
  type Hierarchy,
  type Ref
} from '@hcengineering/core'
import { translate } from '@hcengineering/platform'
import { isEmptyMarkup } from '@hcengineering/text'
import { Type } from 'typebox'
import { cardMasterTagDetailsTool } from './card.master_tag_details'
import { cardCreateToolId, cardListMasterTagsToolId, cardListSpacesToolId } from './tool-ids'
import {
  getRequiredCardCreateAttributes,
  isCollaborativeAttribute,
  isCreatableCardType,
  isSystemAttribute
} from './utils'
import { AttributeUpdateSchema, MentionError, cardAttributeValueInstructions, createCardContentRef } from '../shared'
import { type AttributeUpdate } from '../shared/attribute.update'
import { prepareCardAttributes } from './attribute-values'

export const CreateCardInputSchema = Type.Object(
  {
    spaceId: Type.String({
      description: `Stable card space identifier returned by ${cardListSpacesToolId}.`
    }),
    masterTagId: Type.String({
      description: `Stable card type or subtype identifier returned by ${cardListMasterTagsToolId} for this space.`
    }),
    title: Type.Optional(
      Type.String({
        description: 'Card title based on the user request. Omit it if the user has not provided enough information.'
      })
    ),
    content: Type.Optional(
      Type.String({
        description:
          'Initial card collaborative content as HTML. Create a mention with ' +
          '<span data-type="reference" data-id="..." data-objectclass="..."></span> targeting an accessible ' +
          'Person, Employee, or Organization; the server resolves and fills the label. @here, @everyone, ' +
          'and other target classes are rejected.'
      })
    ),
    parentId: Type.Optional(
      Type.String({
        description: 'Optional parent card identifier.'
      })
    ),
    attributes: Type.Optional(
      Type.Array(AttributeUpdateSchema, {
        description: `Own and inherited attribute values for the selected card type. Use keys returned by ${cardMasterTagDetailsTool.name}. Use top-level content for card content HTML.`
      })
    ),
    tags: Type.Optional(
      Type.Array(
        Type.Object(
          {
            id: Type.String({
              description: `Stable tag identifier returned by ${cardMasterTagDetailsTool.name} tags.`
            }),
            attributes: Type.Optional(
              Type.Array(AttributeUpdateSchema, {
                description:
                  'Tag attribute values. Use only attribute ids from this tag attributes. Collaborative attributes are not accepted here; exposed collaborative content values are HTML.'
              })
            )
          },
          {
            description: 'Tag mixin to assign to the new card.'
          }
        ),
        {
          description: 'Tag mixins to assign to the new card.'
        }
      )
    )
  },
  {
    description: 'Parameters for creating a card.'
  }
)

export const CreateCardOutputSchema = Type.Object(
  {
    id: Type.String({
      description: 'Stable identifier of the created card.'
    }),
    appliedDefaults: Type.Optional(
      Type.Array(
        Type.Object({
          key: Type.String({ description: 'Attribute key from the card type details.' }),
          value: Type.Unknown({ description: 'Default value written on creation.' })
        }),
        { description: 'Visible card field defaults applied when the caller omitted a value.' }
      )
    )
  },
  {
    description: 'Created card identifier.'
  }
)

export const cardCreateTool = createTool({
  name: cardCreateToolId,
  title: 'Create card',
  description:
    'Create a card. Card collaborative content goes to top-level content as HTML. ' +
    'Master attributes go to attributes and tag mixin fields go to tags[].attributes. ' +
    `Read ${cardMasterTagDetailsTool.name} first. Use values from the request or reliably determined from the request and ` +
    'lookups. Omit card attributes to use their configured defaults. A nonempty default, including false or 0, ' +
    'can satisfy a field marked required. Leave unspecified optional fields empty or at their defaults. ' +
    'A field with a Show when filter is required only when the filter matches the draft. ' +
    'Ask one question for all unresolved required fields and any ambiguous values explicitly requested by the user. ' +
    'For an ambiguous Select, include up to three matching options. Never invent values or use placeholders. ' +
    'If missing_required_fields is returned, ask about all fields in error.details.missingFields together. ' +
    'After the answer, retry with the original arguments and the supplied values. ' +
    'If the card type requires confirmation or creation is known to trigger sending, signing, or accounting, ' +
    'summarize the proposed card and confirm before calling this tool. Report inferred values and appliedDefaults after creation. ' +
    cardAttributeValueInstructions,
  inputSchema: CreateCardInputSchema,
  outputSchema: CreateCardOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false
  },
  execute: async (args, toolCtx: PlatformContext) => {
    const { client, hierarchy } = toolCtx

    const spaceId = args.spaceId as Ref<CardSpace>
    const parentId = args.parentId as Ref<Card> | undefined
    const attributes = args.attributes ?? []
    const tags = args.tags ?? []

    const space = await client.findOne(card.class.CardSpace, { _id: spaceId })
    if (space === undefined) {
      return toolFail('Card space not found', 'invalid_space_id')
    }

    const masterTag = await client.findOne(card.class.MasterTag, { _id: args.masterTagId as Ref<MasterTag> })
    if (masterTag === undefined || !isCreatableCardType(hierarchy, masterTag, space)) {
      return toolFail('Master tag not found', 'invalid_master_tag_id')
    }

    const masterTagId = masterTag._id
    const title = args.title ?? ''
    const missingFields = await findMissingCreateFields(hierarchy, masterTagId, title, attributes)
    if (missingFields.length > 0) {
      return toolFail(
        'Ask the user for all missing required fields in one question. After their reply, retry with the original arguments and the supplied values.',
        'missing_required_fields',
        { details: { missingFields } }
      )
    }

    const data: Data<Card> & Record<string, unknown> = {
      title,
      rank: '',
      blobs: {},
      parentInfo: [],
      content: '' as MarkupBlobRef
    }

    // Handle ParentInfo

    if (parentId !== undefined) {
      const parent = await client.findOne(card.class.Card, { _id: parentId })
      if (parent === undefined) {
        return toolFail('Parent not found', 'invalid_parent_id')
      }
      data.parentInfo = [
        ...(parent.parentInfo ?? []),
        {
          _id: parent._id,
          _class: parent._class,
          title: parent.title
        }
      ]
    }

    // Handle MasterTag attributes

    const allAttributes = hierarchy.getAllAttributes(masterTagId, core.class.Doc)
    const prepared = await prepareCardAttributes(toolCtx, allAttributes, attributes, 'invalid_attribute')
    if (!prepared.ok) return prepared
    Object.assign(data, prepared.output, { title })

    // Handle Tag mixin attributes

    const tagMixins = new Map<Ref<Tag>, Record<string, unknown>>()
    const ancestors = hierarchy.getAncestors(masterTagId)
    for (const tag of tags) {
      const tagId = tag.id as Ref<Tag>
      if (tagMixins.has(tagId)) {
        return toolFail(`Duplicate tag ${tagId}`, 'duplicate_tag_id')
      }

      const tagDoc = await client.findOne(card.class.Tag, { _id: tagId })
      if (tagDoc === undefined) {
        return toolFail(`Tag ${tagId} not found`, 'invalid_tag_id')
      }
      if (!isPossibleMixin(hierarchy, masterTagId, ancestors, tagId)) {
        return toolFail(`Tag ${tagId} is not applicable to master tag ${masterTagId}`, 'invalid_tag_id')
      }

      const tagAttributes = hierarchy.getOwnAttributes(tagId)
      const prepared = await prepareCardAttributes(
        toolCtx,
        tagAttributes,
        tag.attributes ?? [],
        'invalid_attribute',
        tagId
      )
      if (!prepared.ok) return prepared
      tagMixins.set(tagId, prepared.output)
    }

    const defaultedKeys = Array.from(allAttributes)
      .filter(
        ([key, attr]) =>
          data[key] === undefined &&
          attr.defaultValue != null &&
          attr.hidden !== true &&
          !isSystemAttribute(attr) &&
          !isCollaborativeAttribute(attr)
      )
      .map(([key]) => key)
    // fillDefaults mutates data in place.
    const dataWithDefaults = fillDefaults<Card>(hierarchy, data, masterTagId)
    const appliedDefaults = defaultedKeys.flatMap((key) => (data[key] === undefined ? [] : [{ key, value: data[key] }]))

    const cardId = generateId<Card>()
    try {
      dataWithDefaults.content = await createCardContentRef(toolCtx, masterTagId, cardId, args.content)
    } catch (error: unknown) {
      if (error instanceof MentionError) return toolFail(error.message, error.code)
      return toolFail('Could not create card collaborative content', 'collaborative_content_failed')
    }

    await client.createDoc(masterTagId, spaceId, dataWithDefaults, cardId)

    for (const [tagId, tagData] of tagMixins) {
      await client.createMixin(cardId, masterTagId, spaceId, tagId, tagData)
    }

    const result = { id: cardId, ...(appliedDefaults.length > 0 ? { appliedDefaults } : {}) }
    return toolOk(result)
  }
})

interface MissingCreateField {
  key: string
  label: string
}

async function findMissingCreateFields (
  hierarchy: Hierarchy,
  masterTagId: Ref<MasterTag>,
  title: string,
  attributes: AttributeUpdate[]
): Promise<MissingCreateField[]> {
  const values = Object.fromEntries(attributes.map(({ key, value }) => [key, value]))
  const draftData: Partial<Card> = { ...values, title, _class: masterTagId }
  const draft = draftData as Card
  fillDefaults(hierarchy, draft, masterTagId)
  const missing = Array.from(getRequiredCardCreateAttributes(hierarchy, masterTagId)).filter(([key, attr]) => {
    if (!isAttributeVisible(hierarchy, attr, draft)) return false
    const value: unknown = Object.hasOwn(values, key) ? values[key] : undefined
    return !isCreateFieldFilled(hierarchy, attr, value === undefined ? attr.defaultValue : value)
  })

  const fields = await Promise.all(
    missing.map(async ([key, attr]) => ({ key, label: await translate(attr.label, {}) }))
  )
  return title.trim() === '' ? [{ key: 'title', label: 'Title' }, ...fields] : fields
}

function isCreateFieldFilled (hierarchy: Hierarchy, attr: AnyAttribute, value: unknown): boolean {
  // Match the presence checks in CreateCardFields.svelte.
  if (value == null) return false
  if (hierarchy.isDerived(attr.type._class, core.class.TypeMarkup)) {
    return typeof value === 'string' && !isEmptyMarkup(value)
  }
  if (typeof value === 'string') return value.trim().length > 0
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.length > 0
  return true
}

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
