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

import { coerceEnum, enumValidator, getEnumDataAttribute } from '../utils'

const VALUES = ['left', 'center', 'right'] as const

function element (attrs: Record<string, string>): HTMLElement {
  return { getAttribute: (name: string) => attrs[name] ?? null } as any
}

describe('coerceEnum', () => {
  it('returns allowed values as is', () => {
    for (const value of VALUES) {
      expect(coerceEnum(value, VALUES)).toBe(value)
    }
  })

  it('ignores case and surrounding whitespace', () => {
    expect(coerceEnum(' Center ', VALUES)).toBe('center')
    expect(coerceEnum('RIGHT', VALUES)).toBe('right')
  })

  it('returns the canonical spelling of values that are not lowercase', () => {
    expect(coerceEnum('camelcase', ['camelCase', 'UPPER'] as const)).toBe('camelCase')
    expect(coerceEnum(' upper ', ['camelCase', 'UPPER'] as const)).toBe('UPPER')
  })

  it('maps aliases onto canonical values', () => {
    expect(coerceEnum('start', VALUES, { start: 'left', end: 'right' })).toBe('left')
    expect(coerceEnum('end', VALUES, { start: 'left', end: 'right' })).toBe('right')
  })

  it('does not treat inherited object keys as aliases', () => {
    expect(coerceEnum('toString', VALUES)).toBeNull()
    expect(coerceEnum('__proto__', VALUES)).toBeNull()
  })

  it.each(['', 'justify', 'bogus', null, undefined, 1, false, {}])('gives the fallback for %p', (value) => {
    expect(coerceEnum(value, VALUES)).toBeNull()
    expect(coerceEnum(value, VALUES, {}, 'center')).toBe('center')
  })
})

describe('enumValidator', () => {
  it('accepts allowed values and null only when nullable', () => {
    const strict = enumValidator(VALUES)
    const nullable = enumValidator(VALUES, true)
    for (const value of VALUES) {
      expect(() => {
        strict(value)
      }).not.toThrow()
    }
    expect(() => {
      nullable(null)
    }).not.toThrow()
    expect(() => {
      strict(null)
    }).toThrow(RangeError)
  })

  it('rejects other values with a RangeError naming the allowed ones', () => {
    const validate = enumValidator(VALUES, true)
    for (const value of ['', 'justify', 'Left', 1, undefined]) {
      expect(() => {
        validate(value)
      }).toThrow('Expected one of: left, center, right, null.')
    }
  })

  it('exposes its constraints for schema descriptions', () => {
    const nullable = enumValidator(VALUES, true)
    const strict = enumValidator(VALUES)
    expect([nullable.values, nullable.nullable]).toEqual([VALUES, true])
    expect([strict.values, strict.nullable]).toEqual([VALUES, false])
    expect(enumValidator(VALUES, true, { start: 'left' }).aliases).toEqual({ start: 'left' })
    expect(strict.aliases).toEqual({})
  })
})

describe('getEnumDataAttribute', () => {
  it('parses known values and coerces unknown ones to the default', () => {
    const attr = getEnumDataAttribute('align', VALUES, { nullable: true })
    expect(attr.default).toBeNull()
    expect(attr.parseHTML?.(element({ 'data-align': 'center' }))).toBe('center')
    expect(attr.parseHTML?.(element({ 'data-align': '' }))).toBeNull()
    expect(attr.parseHTML?.(element({ 'data-align': 'justify' }))).toBeNull()
    expect(attr.parseHTML?.(element({}))).toBeNull()
  })

  it('uses the configured default and aliases', () => {
    const attr = getEnumDataAttribute('kind', VALUES, { default: 'left', aliases: { start: 'left', end: 'right' } })
    expect(attr.default).toBe('left')
    expect(attr.parseHTML?.(element({ 'data-kind': 'end' }))).toBe('right')
    expect(attr.parseHTML?.(element({ 'data-kind': 'weird' }))).toBe('left')
  })

  it('exposes its aliases on the validator for content repair', () => {
    const attr = getEnumDataAttribute('kind', VALUES, { default: 'left', aliases: { end: 'right' } })
    expect((attr.validate as any).aliases).toEqual({ end: 'right' })
    expect(() => {
      ;(attr.validate as (value: unknown) => void)('end')
    }).toThrow(RangeError)
  })

  it('keeps the schema validation strict', () => {
    const nullable = getEnumDataAttribute('align', VALUES, { nullable: true })
    const required = getEnumDataAttribute('kind', VALUES, { default: 'left' })
    const validateNullable = nullable.validate as (value: unknown) => void
    const validateRequired = required.validate as (value: unknown) => void
    expect(() => {
      validateNullable(null)
    }).not.toThrow()
    expect(() => {
      validateNullable('justify')
    }).toThrow(RangeError)
    expect(() => {
      validateRequired(null)
    }).toThrow(RangeError)
  })

  it('renders the value as a data attribute', () => {
    const attr = getEnumDataAttribute('align', VALUES, { nullable: true })
    expect(attr.renderHTML?.({ align: 'right' })).toEqual({ 'data-align': 'right' })
    expect(attr.renderHTML?.({ align: null })).toBeNull()
  })
})
