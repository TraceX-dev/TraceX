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

import { Type, type Static } from 'typebox'
import { cardMasterTagDetailsToolId } from '../card/tool-ids'
import { objectLookupToolId } from '../object/tool-ids'

export const cardAttributeValueInstructions =
  `Read field metadata with ${cardMasterTagDetailsToolId}. For Select, copy the exact stored string from type.values. ` +
  `For Reference names, call ${objectLookupToolId} with classId from type.referenceOf.id and name from the user's request. ` +
  'Use the returned ID for a unique match. If no match is found or multiple objects match, ask the user to clarify before calling this tool. ' +
  'A Reference ID provided by the user can be passed directly. For an array, apply these rules to each item using type.items.'

export const AttributeUpdateSchema = Type.Object(
  {
    key: Type.String({
      description: `Stable attribute key returned by ${cardMasterTagDetailsToolId}.`
    }),
    value: Type.Any({
      description:
        'Attribute value. Use the exact metadata option for Select and the object ID for Reference. ' +
        'Use an array for array fields. When updating a card, use null to clear an attribute with nullable: true.'
    })
  },
  {
    description: 'Attribute value.'
  }
)

export type AttributeUpdate = Static<typeof AttributeUpdateSchema>
