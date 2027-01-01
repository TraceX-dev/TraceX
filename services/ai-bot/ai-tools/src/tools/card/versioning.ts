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

import card, { type Card } from '@hcengineering/card'
import { type DocumentQuery, type Ref, SortingOrder, type TxOperations } from '@hcengineering/core'
import { Type, type Static } from 'typebox'

export const CardVersionSelectorSchema = Type.Union(
  [
    Type.Literal('latest', {
      description: 'The latest visible version of the card series.'
    }),
    Type.Literal('effective', {
      description: 'The visible version currently marked effective in the card series.'
    }),
    Type.Integer({
      minimum: 1,
      description: 'Exact positive version number resolved within the visible card series.'
    })
  ],
  {
    description:
      'Optional version selector resolved within the visible card series. Omit it to read the exact card identifier.'
  }
)

export type CardVersionSelector = Static<typeof CardVersionSelectorSchema>

export const CardVersionMetadataSchema = Type.Object(
  {
    baseId: Type.Optional(
      Type.String({
        description: 'Base document identifier for versioned cards.'
      })
    ),
    version: Type.Optional(
      Type.Number({
        description: 'Card document version number.'
      })
    ),
    isLatest: Type.Optional(
      Type.Boolean({
        description: 'Whether this card is the latest version.'
      })
    ),
    isEffective: Type.Optional(
      Type.Boolean({
        description: 'Whether this version is marked effective.'
      })
    ),
    versionCreationDisabled: Type.Optional(
      Type.Boolean({
        description: 'Whether new version creation is currently disabled on this card.'
      })
    ),
    docCreatedBy: Type.Optional(
      Type.String({
        description: 'Account identifier that created this document version.'
      })
    )
  },
  {
    description: 'Card document version metadata.'
  }
)

export function buildCardVersionMetadata (doc: Card): Static<typeof CardVersionMetadataSchema> {
  return {
    baseId: doc.baseId,
    version: doc.version,
    isLatest: doc.isLatest,
    isEffective: doc.isEffective,
    versionCreationDisabled: doc.versionCreationDisabled,
    docCreatedBy: doc.docCreatedBy
  }
}

export function getCardSeriesId (doc: Card): Ref<Card> {
  return (doc.baseId ?? doc._id) as Ref<Card>
}

export async function resolveCardVersion (
  client: TxOperations,
  doc: Card,
  selector: CardVersionSelector
): Promise<Card | undefined> {
  const query: DocumentQuery<Card> = { baseId: getCardSeriesId(doc) }
  if (selector === 'latest') {
    query.isLatest = true
  } else if (selector === 'effective') {
    query.isLatest = { $in: [true, false] }
    query.isEffective = true
  } else {
    query.version = selector
  }
  const versions = await client.findAll(card.class.Card, query, {
    sort: { version: SortingOrder.Descending }
  })
  const sorted = [...versions].sort((left, right) => (right.version ?? 0) - (left.version ?? 0))
  if (selector === 'latest') return sorted.find((version) => version.isLatest === true)
  if (selector === 'effective') return sorted.find((version) => version.isEffective === true)
  return sorted.find((version) => version.version === selector)
}

export function applyCardVersionFilter (query: DocumentQuery<Card>, version: 'latest' | 'effective' | 'all'): void {
  if (version === 'all') {
    query.isLatest = { $in: [true, false] }
  } else if (version === 'effective') {
    query.isLatest = { $in: [true, false] }
    query.isEffective = true
  } else {
    query.isLatest = { $in: [true, undefined] }
  }
}
