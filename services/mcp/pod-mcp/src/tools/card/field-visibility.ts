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

import core, {
  type AnyAttribute,
  type Doc,
  type DocumentQuery,
  type Enum,
  type EnumOf,
  type TxOperations
} from '@hcengineering/core'
import { CardTypeError } from './type-access'

const NUMERIC_OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const
const OPERATORS = ['eq', 'ne', 'exists', ...NUMERIC_OPERATORS, 'in'] as const

export interface ShowWhen {
  key: string
  operator: (typeof OPERATORS)[number]
  value?: string | number | boolean | string[]
}

interface ResolvedShowWhen {
  filter: DocumentQuery<Doc>
  source: AnyAttribute
  enumeration?: Enum
}

export const SHOW_WHEN_PROPERTY = {
  description: 'Show when filter. Use null to clear it, or supply a source field key, operator and matching value.',
  oneOf: [
    { type: 'null' },
    {
      type: 'object',
      properties: {
        key: { type: 'string', minLength: 1, description: 'Source field key available on the field owner.' },
        operator: { enum: OPERATORS },
        value: {
          description: 'Use true for a checked checkbox and false for unchecked. Omit value for exists.',
          oneOf: [
            { type: 'string' },
            { type: 'number' },
            { type: 'boolean' },
            { type: 'array', items: { type: 'string' }, minItems: 1 }
          ]
        }
      },
      required: ['key', 'operator'],
      additionalProperties: false
    }
  ]
}

export const VISIBLE_IF_PROPERTY = {
  type: ['object', 'null'],
  description: 'Stored Show when filter over field keys. Null means there is no filter.',
  additionalProperties: true
}

const SOURCE_TYPES = new Set([core.class.TypeString, core.class.TypeNumber, core.class.TypeBoolean, core.class.EnumOf])

/** Validates one filter using the same source types and operators as Edit Attribute. */
export async function resolveShowWhen (
  client: TxOperations,
  attribute: AnyAttribute,
  rule: ShowWhen
): Promise<ResolvedShowWhen> {
  const { key, operator, value } = rule
  const source = client.getHierarchy().findAttribute(attribute.attributeOf, key)
  if (
    attribute.name === 'title' ||
    source === undefined ||
    source.name === 'title' ||
    source._id === attribute._id ||
    source.hidden === true ||
    !SOURCE_TYPES.has(source.type._class)
  ) {
    throw new CardTypeError(
      'invalid_visibility_source',
      'Choose a different eligible field from card_master_tag_details.'
    )
  }

  if (operator === 'exists' && value === undefined) return { filter: { [key]: { $exists: true } }, source }
  const type = source.type._class
  const enumeration =
    type === core.class.EnumOf ? await client.findOne(core.class.Enum, { _id: (source.type as EnumOf).of }) : undefined
  const options = enumeration?.enumValues ?? []
  const validValue =
    type === core.class.TypeNumber
      ? typeof value === 'number' && Number.isFinite(value)
      : type === core.class.TypeBoolean
        ? typeof value === 'boolean'
        : typeof value === 'string' && value.trim() !== '' && (type !== core.class.EnumOf || options.includes(value))
  if ((operator === 'eq' || operator === 'ne') && validValue) {
    return { filter: { [key]: operator === 'eq' ? value : { $ne: value } }, source, enumeration }
  }
  if (NUMERIC_OPERATORS.some((candidate) => candidate === operator) && type === core.class.TypeNumber && validValue) {
    return { filter: { [key]: { [`$${operator}`]: value } }, source }
  }
  if (
    operator === 'in' &&
    type === core.class.EnumOf &&
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => options.includes(item))
  ) {
    return { filter: { [key]: { $in: value } }, source, enumeration }
  }
  throw new CardTypeError('invalid_visibility_filter', 'Use an operator and value supported by the source field type.')
}
