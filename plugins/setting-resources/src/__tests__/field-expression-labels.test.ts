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

import {
  displayFieldFormula,
  displayIdentifierTemplate,
  fieldReference,
  isCounterReference,
  makeFieldLabels,
  resolveFieldFormula,
  resolveIdentifierTemplate
} from '../field-expression-labels'

describe('formula field labels', () => {
  it('saves field names and displays current labels after a rename', () => {
    const labels = new Map([
      ['customQty', 'Количество'],
      ['customPrice', 'Цена за единицу']
    ])
    const stored = resolveFieldFormula('[Количество] * [Цена за единицу]', labels)
    expect(stored).toBe('customQty * customPrice')

    labels.set('customPrice', 'Стоимость единицы')
    expect(displayFieldFormula(stored, labels)).toBe('[Количество] * [Стоимость единицы]')
  })

  it('preserves quoted text, numeric exponents, and function names', () => {
    const labels = new Map([
      ['concat', 'Склейка'],
      ['e3', 'Экспонента'],
      ['price', 'Цена']
    ])
    const stored = 'concat("Price: [Цена]", price, 1e3)'
    expect(displayFieldFormula(stored, labels)).toBe('concat("Price: [Цена]", [Цена], 1e3)')
    expect(resolveFieldFormula(displayFieldFormula(stored, labels), labels)).toBe(stored)
  })

  it('assigns distinct labels for duplicate titles and escapes brackets and backslashes', () => {
    const labels = makeFieldLabels(
      new Map([
        ['first', 'Цена'],
        ['second', 'Цена'],
        ['existing', 'Цена (1)'],
        ['escaped', 'Цена]\\USD']
      ])
    )
    expect(resolveFieldFormula('[Цена (2)] + [Цена (3)] + [Цена (1)]', labels)).toBe('first + second + existing')
    expect(() => resolveFieldFormula('[Цена]', labels)).toThrow('Unknown or ambiguous field')
    expect(resolveFieldFormula(fieldReference('Цена]\\USD'), labels)).toBe('escaped')
  })

  it('keeps adjacent tokens separate so an invalid expression cannot select another field', () => {
    const labels = new Map([
      ['a', 'A'],
      ['b', 'B'],
      ['ab', 'Другой']
    ])
    expect(resolveFieldFormula('[A][B]', labels)).toMatch(/^a +b$/)
    expect(resolveFieldFormula('[A]2', labels)).toBe('a 2')
  })
})

describe('identifier template field labels', () => {
  it('uses the current labels, keeping the stored template and counter padding', () => {
    const labels = new Map([
      ['customRegion', 'Регион'],
      ['customDepartment', 'Отдел']
    ])
    const stored = 'REQ-{customRegion}-{counter:3}-{customDepartment}'
    const display = 'REQ-[Регион]-[counter:3]-[Отдел]'
    expect(displayIdentifierTemplate(stored, labels)).toBe(display)
    expect(resolveIdentifierTemplate(display, labels)).toBe(stored)
    labels.set('customDepartment', 'Подразделение')
    expect(displayIdentifierTemplate(stored, labels)).toBe('REQ-[Регион]-[counter:3]-[Подразделение]')
  })

  it('keeps counter syntax distinct from field labels', () => {
    const labels = makeFieldLabels(new Map([['customCounter', 'counter:3']]), isCounterReference)
    expect(resolveIdentifierTemplate('[counter:3]-[counter:3 (1)]', labels)).toBe('{counter:3}-{customCounter}')
    expect(() => resolveIdentifierTemplate('[Отдел]-[counter]', labels)).toThrow('Unknown or ambiguous field')
  })

  it('round-trips literal brackets and backslashes in saved templates', () => {
    const labels = new Map([['customRegion', 'Регион]']])
    const stored = 'REQ-[{customRegion}]\\{counter}'
    const display = 'REQ-\\[[Регион\\]]\\]\\\\[counter]'
    expect(displayIdentifierTemplate(stored, labels)).toBe(display)
    expect(resolveIdentifierTemplate(display, labels)).toBe(stored)
  })
})
