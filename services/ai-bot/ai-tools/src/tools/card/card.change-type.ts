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

import { createTool, type PlatformContext, toolFail, toolOk } from '@hcengineering/ai-core'
import card, { type Card, type CardSpace, type MasterTag } from '@hcengineering/card'
import { fillDefaults, getDiffUpdate, type DocumentUpdate, type Hierarchy, type Ref } from '@hcengineering/core'
import platform, { errorToStatus } from '@hcengineering/platform'
import { Type } from 'typebox'
import { cardChangeTypeToolId, cardGetToolId, cardListMasterTagsToolId, cardSearchToolId } from './tool-ids'
import { isCardTypeChangeAllowed } from './utils'

const ChangeCardTypeInputSchema = Type.Object({
  cardId: Type.String({ description: `Stable card identifier returned by ${cardSearchToolId}.` }),
  masterTagId: Type.String({
    description: `Target type identifier from ${cardListMasterTagsToolId} for the card's space, or previousMasterTagId from a prior type change.`
  })
})

const ChangeCardTypeOutputSchema = Type.Object({
  id: Type.String({ description: 'Stable card identifier.' }),
  previousMasterTagId: Type.String({ description: 'Type identifier before the operation.' }),
  masterTagId: Type.String({ description: 'Current type identifier.' }),
  changed: Type.Boolean({ description: 'Whether the card type changed.' })
})

export const cardChangeTypeTool = createTool({
  name: cardChangeTypeToolId,
  title: 'Change card type',
  description:
    `Change an existing card's type in its current space. Use ${cardGetToolId} to read the card and its space. ` +
    'Compatible fields carry over, and defaults fill missing fields. Card ID and content are preserved. ' +
    'Fields absent from the target type are hidden and become available again when returning to a type that defines them.',
  inputSchema: ChangeCardTypeInputSchema,
  outputSchema: ChangeCardTypeOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true
  },
  execute: async (args, { client, hierarchy }: PlatformContext) => {
    const doc = await client.findOne(card.class.Card, { _id: args.cardId as Ref<Card> })
    if (doc === undefined) return toolFail(`Card not found: ${args.cardId}`, 'card_not_found')
    if (doc.readonly === true || doc.isLatest === false) return toolFail('Card is readonly', 'readonly_card')

    const [space, target] = await Promise.all([
      client.findOne(card.class.CardSpace, { _id: doc.space as Ref<CardSpace> }),
      client.findOne(card.class.MasterTag, { _id: args.masterTagId as Ref<MasterTag> })
    ])
    if (space === undefined) return toolFail('Card space not found', 'invalid_space_id')
    if (target === undefined || !isCardTypeChangeAllowed(hierarchy, target, space, doc._class)) {
      return toolFail('Target type is not available for this card', 'invalid_master_tag_id')
    }

    const result = { id: doc._id, previousMasterTagId: doc._class, masterTagId: target._id }
    if (doc._class === target._id) return toolOk({ ...result, changed: false })

    const update = getCardTypeUpdate(hierarchy, doc, target._id)
    try {
      await client.updateDoc(doc._class, doc.space, doc._id, update)
    } catch (error) {
      if (errorToStatus(error).code === platform.status.Forbidden) {
        return toolFail('You do not have permission to change this card type', 'permission_denied')
      }
      throw error
    }

    return toolOk({ ...result, changed: true })
  }
})

// Keep the field transfer rules in sync with the ChangeType component.
function getCardTypeUpdate (
  hierarchy: Hierarchy,
  doc: Card,
  target: Ref<MasterTag>
): DocumentUpdate<Card> & Pick<Card, '_class'> {
  const base = card.class.Card
  const baseAttributes = hierarchy.getAllAttributes(base)
  const sourceAttributes = hierarchy.getAllAttributes(doc._class, base)
  const targetAttributes = hierarchy.getAllAttributes(target, base)
  const renamedFields = Array.from(targetAttributes.values()).filter(
    (attr) => !sourceAttributes.has(attr.name) && !baseAttributes.has(attr.name)
  )

  const stored = doc as Card & Record<string, unknown>
  const updated: Card = { ...doc }
  const updatedFields = updated as Card & Record<string, unknown>
  for (const [key, attr] of sourceAttributes) {
    const storedValue = stored[key]
    if (storedValue === undefined || targetAttributes.has(key) || baseAttributes.has(key)) continue

    const match = renamedFields.find(
      (field) => field.label === attr.label && getDiffUpdate(attr, { type: field.type }).type === undefined
    )
    if (match !== undefined) updatedFields[match.name] = storedValue
  }

  fillDefaults(hierarchy, updated, target)
  const values: DocumentUpdate<Card> & Record<string, unknown> = {}
  for (const key of targetAttributes.keys()) {
    if (!baseAttributes.has(key)) values[key] = updatedFields[key]
  }

  return { ...getDiffUpdate(doc, values), _class: target }
}
