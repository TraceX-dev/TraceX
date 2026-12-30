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
import card, { type MasterTag, type Tag } from '@hcengineering/card'
import core, { type Hierarchy, type Ref, type TxOperations } from '@hcengineering/core'
import { translate } from '@hcengineering/platform'
import { Type } from 'typebox'
import { cardCreateToolId, cardListMasterTagsToolId, cardMasterTagDetailsToolId, cardUpdateToolId } from './tool-ids'
import { AttributeDetailsSchema, buildAttributeDetails } from '../shared'
import { getRequiredCardCreateAttributes, isCollaborativeAttribute } from './utils'

export const MasterTagDetailsInputSchema = Type.Object(
  {
    masterTagId: Type.String({
      description: `Stable master tag identifier returned by ${cardListMasterTagsToolId}.`
    })
  },
  {
    description: 'Parameters for loading card master tag details.'
  }
)

export const MasterTagDetailsOutputSchema = Type.Object(
  {
    id: Type.String({
      description: 'Stable master tag identifier.'
    }),
    label: Type.String({
      description: 'Human-readable master tag label.'
    }),
    description: Type.Optional(
      Type.String({
        description: 'Human-readable master tag description.'
      })
    ),
    removed: Type.Boolean({
      description: 'Whether the master tag has been removed.'
    }),
    versioning: Type.Object(
      {
        enabled: Type.Boolean({
          description: 'Whether cards of this master tag support document versioning.'
        }),
        creationManagedByProcess: Type.Boolean({
          description: 'Whether version creation is managed by a process.'
        }),
        effectiveManagedByProcess: Type.Boolean({
          description: 'Whether making versions effective is managed by a process.'
        })
      },
      {
        description: 'Versioning settings for this master tag.'
      }
    ),
    attributes: Type.Array(AttributeDetailsSchema, {
      description:
        'Own and inherited attributes, including custom collaborative fields, creation requirements, and configured defaults. Use top-level title and content for the card title and built-in HTML content.'
    }),
    tags: Type.Array(
      Type.Object(
        {
          id: Type.String({
            description: `Stable tag identifier to use in ${cardCreateToolId} and ${cardUpdateToolId} tags.`
          }),
          label: Type.String({
            description: 'Human-readable tag label.'
          }),
          description: Type.Optional(
            Type.String({
              description: 'Human-readable tag description.'
            })
          ),
          removed: Type.Boolean({
            description: 'Whether the tag has been removed.'
          }),
          attributes: Type.Array(AttributeDetailsSchema, {
            description:
              'Fields declared by this tag, including custom collaborative fields. Configured tag defaults are metadata and are not applied by card creation.'
          })
        },
        {
          description: 'Applicable tag mixin for this master tag.'
        }
      ),
      {
        description: 'Tag mixins that can be assigned to cards of this master tag.'
      }
    )
  },
  {
    description: 'Master tag details including master attributes and applicable tag mixins.'
  }
)

export const cardMasterTagDetailsTool = createTool({
  name: cardMasterTagDetailsToolId,
  title: 'Get card type details',
  description:
    'Read the selected card type before creating a card. Returns card type and tag fields with stable keys, owner IDs, ' +
    'field types, allowed Select values, Reference targets, creation requirements, configured defaults, and ' +
    'versioning settings including process-managed creation and effective flags. ' +
    'Custom collaborative fields are included. Card title is always required at creation. ' +
    'Built-in card content is HTML in the top-level content field.',
  inputSchema: MasterTagDetailsInputSchema,
  outputSchema: MasterTagDetailsOutputSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true
  },
  execute: async (args, toolCtx: PlatformContext) => {
    const { client, hierarchy } = toolCtx

    const masterTagId = args.masterTagId as Ref<MasterTag>

    const masterTag = await client.findOne(card.class.MasterTag, { _id: masterTagId })
    if (masterTag === undefined) {
      return toolFail('Master tag not found', 'invalid_master_tag_id')
    }

    const versionable = hierarchy.classHierarchyMixin(masterTag._id, core.mixin.VersionableClass)
    const attributes = hierarchy.getAllAttributes(masterTagId, core.class.Doc)
    const requiredAttributes = getRequiredCardCreateAttributes(hierarchy, masterTagId)
    const tags = await getApplicableTags(client, hierarchy, masterTagId)

    const result = {
      id: masterTag._id,
      label: await translate(masterTag.label, {}),
      description: masterTag.description,
      removed: masterTag.removed === true,
      versioning: {
        enabled: versionable?.enabled ?? false,
        creationManagedByProcess: versionable?.creationManagedByProcess ?? false,
        effectiveManagedByProcess: versionable?.effectiveManagedByProcess ?? false
      },
      attributes: await Promise.all(
        attributes
          .entries()
          .filter(([, attr]) => attr.isCustom === true || !isCollaborativeAttribute(attr))
          .map(async ([key, attr]) => {
            const isTitle = key === 'title'
            const details = await buildAttributeDetails(toolCtx, attr, isTitle || requiredAttributes.has(key))
            return isTitle ? { ...details, nullable: false } : details
          })
          .toArray()
      ),
      tags: await Promise.all(
        tags.map(async (tag) => {
          const label = await translate(tag.label, {})
          return {
            id: tag._id,
            label,
            description: tag.description,
            removed: tag.removed === true,
            attributes: await Promise.all(
              hierarchy
                .getOwnAttributes(tag._id)
                .entries()
                .filter(([, attr]) => attr.isCustom === true || !isCollaborativeAttribute(attr))
                .map(([, attr]) => buildAttributeDetails(toolCtx, attr))
                .toArray()
            )
          }
        })
      )
    }

    return toolOk(result)
  }
})

async function getApplicableTags (
  client: TxOperations,
  hierarchy: Hierarchy,
  masterTagId: Ref<MasterTag>
): Promise<Tag[]> {
  const tags = await client.findAll(card.class.Tag, {})
  const ancestors = hierarchy.getAncestors(masterTagId)
  const result: Tag[] = []

  for (const tag of tags) {
    try {
      const base = hierarchy.getBaseClass(tag._id)
      if (masterTagId === base || ancestors.includes(base)) {
        result.push(tag)
      }
    } catch {
      // ignore malformed / stale mixins
    }
  }

  return result
}
