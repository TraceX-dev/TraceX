//
// Copyright © 2023 Hardcore Engineering Inc.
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

import { Attribute } from '@tiptap/core'

export interface EnumValidator {
  (value: unknown): void
  values: readonly string[]
  nullable: boolean
  /** Lowercase keys. Accepted when parsing or repairing content, never by the validator itself. */
  aliases: Readonly<Record<string, string>>
}

/** A native ProseMirror validator with inspectable constraints from a single value list. */
export function enumValidator (
  values: readonly string[],
  nullable = false,
  aliases: Readonly<Record<string, string>> = {}
): EnumValidator {
  const validate = (value: unknown): void => {
    if (nullable && value === null) return
    if (typeof value !== 'string' || !values.includes(value)) {
      throw new RangeError(`Expected one of: ${values.join(', ')}${nullable ? ', null' : ''}.`)
    }
  }
  return Object.assign(validate, { values, nullable, aliases })
}

/** @public */
export function isEnumValidator (validate: unknown): validate is EnumValidator {
  return typeof validate === 'function' && Array.isArray((validate as Partial<EnumValidator>).values)
}

/**
 * Maps a value onto an allowed one (case-insensitive), then a lowercase alias, else `fallback`.
 * Lets parsers accept foreign HTML instead of failing the strict `enumValidator`.
 *
 * @public
 */
export function coerceEnum<T extends string> (
  value: unknown,
  values: readonly T[],
  aliases: Readonly<Record<string, T>> = {},
  fallback: T | null = null
): T | null {
  if (typeof value !== 'string') return fallback
  const normalized = value.trim().toLowerCase()
  const match = values.find((candidate) => candidate.toLowerCase() === normalized)
  if (match !== undefined) return match
  if (Object.hasOwn(aliases, normalized)) return aliases[normalized]
  return fallback
}

export interface EnumDataAttributeOptions<T extends string> {
  default?: T | null
  nullable?: boolean
  /** Lowercase keys. */
  aliases?: Readonly<Record<string, T>>
}

/**
 * `data-*` enum attribute: strict in the schema, coerced when parsed from HTML.
 *
 * @public
 */
export function getEnumDataAttribute<T extends string> (
  name: string,
  values: readonly T[],
  options: EnumDataAttributeOptions<T> = {}
): Partial<Attribute> {
  const fallback = options.default ?? null
  return {
    ...getDataAttribute(name, {
      default: fallback,
      validate: enumValidator(values, options.nullable ?? fallback === null, options.aliases)
    }),
    parseHTML: (element) => coerceEnum(element.getAttribute(`data-${name}`), values, options.aliases, fallback)
  }
}

/**
 * @public
 */
export function getDataAttribute (
  name: string,
  options?: Partial<Omit<Attribute, 'parseHTML' | 'renderHTML'>>
): Partial<Attribute> {
  const dataName = `data-${name}`

  return {
    default: null,
    parseHTML: (element) => element.getAttribute(dataName),
    renderHTML: (attributes) => {
      if (attributes[name] == null) {
        return null
      }

      return {
        [dataName]: attributes[name]
      }
    },
    ...(options ?? {})
  }
}
