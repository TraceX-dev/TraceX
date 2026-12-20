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

import { toolFail, type PlatformContext } from '@hcengineering/ai-core'
import type { tools } from '@hcengineering/ai-tools'
import card, { type Card, type MasterTag, type Tag } from '@hcengineering/card'
import core, {
  toRank,
  type Association,
  type Class,
  type Doc,
  type DocumentQuery,
  type Hierarchy,
  type IdentifierFormat,
  type Ref
} from '@hcengineering/core'
import view from '@hcengineering/view'
import { VISIBLE_IF_PROPERTY } from './field-visibility'
import { IDENTIFIER_FORMAT_SCHEMA } from './identifier-field'
import { getTagDisplayName, resolveTagSelections } from './tag-selection'

type CardTool = (typeof tools)[number]

interface TagInput {
  id?: string
  name?: string
  attributes?: Array<{ key: string, value: unknown }>
}

interface FieldDetails {
  key: string
  ownerId: Ref<Class<Doc>>
}

interface FieldSettings extends FieldDetails {
  showInForm: boolean
  showInCreate: boolean
  automationOnly: boolean
  visibleIf: DocumentQuery<Doc> | null
  identifierFormat?: IdentifierFormat
  mandatory: boolean
  rank?: string
}

interface TagDetails {
  id: Ref<Tag>
  label: string
  removed: boolean
  attributes: FieldDetails[]
}

interface CardTypeDetails {
  id: Ref<MasterTag>
  attributes: FieldDetails[]
  tags: TagDetails[]
}

interface OutputObjectSchema {
  properties: Record<string, unknown>
  required?: string[]
  oneOf?: Array<{ required: string[] }>
}

const iconProperties = {
  icon: { type: 'string', description: 'Icon resource ID.' },
  iconColor: {
    description: 'Icon value for IconWithEmoji. An image blob ID or Unicode code points.',
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'array', items: { type: 'integer' } }]
  }
}

function fieldSettingsSchema (schema: { items: OutputObjectSchema }): { items: OutputObjectSchema } {
  return {
    ...schema,
    items: {
      ...schema.items,
      properties: {
        ...schema.items.properties,
        showInForm: { type: 'boolean', description: 'Configured value of Show in public form.' },
        showInCreate: { type: 'boolean', description: 'Configured value of Show when creating a card.' },
        automationOnly: { type: 'boolean', description: 'Configured value of Automation only.' },
        visibleIf: VISIBLE_IF_PROPERTY,
        identifierFormat: IDENTIFIER_FORMAT_SCHEMA,
        mandatory: { type: 'boolean', description: 'Configured Mandatory flag in field settings.' },
        rank: { type: 'string', description: 'Field sort rank, including the fallback for older fields.' }
      },
      required: [
        ...new Set([
          ...(schema.items.required ?? []),
          'showInForm',
          'showInCreate',
          'automationOnly',
          'visibleIf',
          'mandatory'
        ])
      ]
    }
  }
}

function describeFields (hierarchy: Hierarchy, fields: FieldDetails[]): FieldSettings[] {
  return fields
    .map((field) => {
      const attribute = hierarchy.findAttribute(field.ownerId, field.key)
      return {
        ...field,
        showInForm: attribute?.showInForm === true,
        showInCreate: attribute?.showInCreate === true,
        automationOnly: attribute?.automationOnly === true,
        visibleIf: attribute?.visibleIf ?? null,
        ...(attribute?.identifierFormat == null ? {} : { identifierFormat: attribute.identifierFormat }),
        mandatory: attribute?.required === true,
        rank: attribute?.rank ?? toRank(attribute?._id)
      }
    })
    .sort((a, b) => (a.rank ?? '').localeCompare(b.rank ?? ''))
}

function describeIcon (type: Class<Doc> | undefined): object {
  return { icon: type?.icon, iconColor: type?.icon === view.ids.IconWithEmoji ? type?.color : undefined }
}

async function describeCardType (details: CardTypeDetails, { client, hierarchy }: PlatformContext): Promise<object> {
  const endpointIds = [
    ...hierarchy.getAncestors(details.id).map((id) => id as Ref<Class<Doc>>),
    ...details.tags.filter((tag) => !tag.removed).map((tag) => tag.id)
  ]
  const [sideA, sideB, tags] = await Promise.all([
    client.findAll(core.class.Association, { classA: { $in: endpointIds } }),
    client.findAll(core.class.Association, { classB: { $in: endpointIds } }),
    details.tags.length === 0 ? [] : client.findAll(card.class.Tag, { _id: { $in: details.tags.map((tag) => tag.id) } })
  ])
  const relations = new Map<Ref<Association>, Association>()
  for (const relation of [...sideA, ...sideB]) relations.set(relation._id, relation)
  const tagsById = new Map(tags.map((tag) => [tag._id, tag]))
  return {
    ...details,
    ...describeIcon(hierarchy.findClass(details.id)),
    attributes: describeFields(hierarchy, details.attributes),
    tags: await Promise.all(
      details.tags.map(async (summary) => {
        const tag = tagsById.get(summary.id)
        const name = tag === undefined ? summary.label : await getTagDisplayName(tag)
        return {
          ...summary,
          label: name,
          name,
          ...describeIcon(tag),
          parentId: tag?.extends,
          attributes: describeFields(hierarchy, summary.attributes)
        }
      })
    ),
    relations: [...relations.values()].map(({ _id: id, classA, classB, nameA, nameB, type, automationOnly }) => ({
      id,
      classA,
      classB,
      nameA,
      nameB,
      type,
      automationOnly: automationOnly === true
    }))
  }
}

function adaptCardTypeDetails (tool: CardTool): CardTool {
  const outputSchema = tool.outputSchema
  const { attributes, tags } = outputSchema.properties
  return {
    ...tool,
    description: `${tool.description} Includes icons, tag parents, ordered fields with Mandatory, Automation only and Show when settings, and relation association IDs.`,
    outputSchema: {
      ...outputSchema,
      properties: {
        ...outputSchema.properties,
        ...iconProperties,
        attributes: fieldSettingsSchema(attributes),
        tags: {
          ...tags,
          items: {
            ...tags.items,
            properties: {
              ...tags.items.properties,
              ...iconProperties,
              attributes: fieldSettingsSchema(tags.items.properties.attributes),
              name: { type: 'string', description: 'Displayed tag name accepted by card_create and card_update.' },
              parentId: { type: 'string', description: 'ID of the card type or tag that owns this tag.' }
            },
            required: [...new Set([...(tags.items.required ?? []), 'name'])]
          }
        },
        relations: {
          type: 'array',
          description: 'Relations for this card type, its ancestors and applicable active tags.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Stable association ID used by relation slots.' },
              classA: { type: 'string' },
              classB: { type: 'string' },
              nameA: { type: 'string' },
              nameB: { type: 'string' },
              type: { enum: ['1:1', '1:N', 'N:N'] },
              automationOnly: { type: 'boolean' }
            },
            required: ['id', 'classA', 'classB', 'nameA', 'nameB', 'type', 'automationOnly']
          }
        }
      },
      required: [...new Set([...(outputSchema.required ?? []), 'relations'])]
    },
    execute: async (input, context) => {
      const result = await tool.execute(input, context)
      if (!result.ok) return result
      const details = result.output as CardTypeDetails
      return { ...result, output: await describeCardType(details, context) }
    }
  }
}

async function updateCardTags (
  tool: CardTool,
  input: Record<string, unknown>,
  context: PlatformContext,
  doc: Card,
  tags: Array<TagInput & { id: Ref<Tag> }>
): ReturnType<CardTool['execute']> {
  const withAttributes = new Set(tags.filter((tag) => (tag.attributes?.length ?? 0) > 0).map((tag) => tag.id))
  const missing = new Set(
    tags.map(({ id }) => id).filter((id) => !withAttributes.has(id) && !context.hierarchy.hasMixin(doc, id))
  )
  if (missing.size === 0) return await tool.execute(input, context)

  // Queue the extra tag assignments with the existing card update after it validates its inputs.
  const batch = context.client.apply(doc._id)
  batch.match(doc._class, {
    _id: doc._id,
    space: doc.space,
    modifiedOn: doc.modifiedOn,
    readonly: { $ne: true },
    isLatest: { $ne: false }
  })
  const result = await tool.execute(input, { ...context, client: batch })
  if (!result.ok) return result
  for (const tag of missing) await batch.createMixin(doc._id, doc._class, doc.space, tag, {})
  if ((await batch.commit()).result) return result
  return toolFail('The card changed. Reload it and verify its values before retrying.', 'card_changed')
}

function adaptTagAssignments (tool: CardTool): CardTool {
  const tags = tagArray(tool.inputSchema.properties.tags)
  return {
    ...tool,
    description: `${tool.description} Select each tag by ID or displayed name. Tag attributes are optional.`,
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, tags } },
    execute: async (rawInput, context) => {
      const input = rawInput as Record<string, unknown>
      const tags = input.tags as TagInput[] | undefined
      if (tags === undefined || tags.length === 0) return await tool.execute(input, context)
      const update = tool.name === 'card_update'
      const id = input.cardId as Ref<Card>
      const doc = update ? await context.client.findOne(card.class.Card, { _id: id }) : undefined
      if (update && doc === undefined) return toolFail(`Card not found: ${id}`, 'card_not_found')
      if (doc?.readonly === true || doc?.isLatest === false) return toolFail('Card is readonly', 'readonly_card')

      const masterTagId = doc?._class ?? (input.masterTagId as Ref<MasterTag>)
      if (doc === undefined && !context.hierarchy.hasClass(masterTagId)) return await tool.execute(input, context)
      const selected = await resolveTagSelections(context, masterTagId, tags, update ? 'invalid_tag' : 'invalid_tag_id')
      if (!selected.ok) return selected
      const sharedTags =
        doc === undefined ? selected.output : selected.output.filter((tag) => (tag.attributes?.length ?? 0) > 0)
      const resolved = { ...input, tags: sharedTags.map(({ id, attributes }) => ({ id, attributes })) }
      return doc === undefined
        ? await tool.execute(resolved, context)
        : await updateCardTags(tool, resolved, context, doc, selected.output)
    }
  }
}

interface TagArraySchema {
  items: OutputObjectSchema
}

function tagArray (schema: TagArraySchema): TagArraySchema {
  return {
    ...schema,
    items: {
      ...schema.items,
      properties: {
        ...schema.items.properties,
        name: { type: 'string', pattern: '\\S', description: 'Displayed tag name. Use id for an ambiguous name.' }
      },
      required: (schema.items.required ?? []).filter((key) => key !== 'id'),
      oneOf: [{ required: ['id'] }, { required: ['name'] }]
    }
  }
}

/** Extends the MCP tool without modifying the shared tool registry used by the built-in bot. */
export function adaptCardTool (tool: CardTool): CardTool {
  switch (tool.name) {
    case 'card_master_tag_details':
      return adaptCardTypeDetails(tool)
    case 'card_create':
    case 'card_update':
      return adaptTagAssignments(tool)
    default:
      return tool
  }
}
