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

import type { AnyAttribute, Type } from './classes'
import core from './component'

export type FormulaValue = string | number | boolean
export type FormulaType = 'string' | 'number' | 'boolean'
type ReadField = (name: string) => FormulaValue | undefined

interface Expression {
  type: FormulaType
  compute: (read: ReadField) => FormulaValue | undefined
}

export interface FieldFormula {
  type: FormulaType
  evaluate: (read: ReadField) => FormulaValue | undefined
  dependencies: Set<string>
}

const TOKEN =
  /\s*(?:("(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([a-zA-Z_][a-zA-Z_0-9]*)|(==|!=|<=|>=|[-+*/<>,()]))/iy
const PRECEDENCE = new Map([
  ['==', 1],
  ['!=', 1],
  ['<', 2],
  ['<=', 2],
  ['>', 2],
  ['>=', 2],
  ['+', 3],
  ['-', 3],
  ['*', 4],
  ['/', 4]
])

export function formulaType (type: Type<unknown>): FormulaType | undefined {
  switch (type._class) {
    case core.class.TypeString:
    case core.class.EnumOf:
      return 'string'
    case core.class.TypeNumber:
      return 'number'
    case core.class.TypeBoolean:
      return 'boolean'
  }
}

export function formulaValue (value: unknown): FormulaValue | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  return typeof value === 'string' || typeof value === 'boolean' ? value : undefined
}

/** Compiles a typed, side-effect-free expression using stored field names. */
export function compileFieldFormula (
  source: string,
  getFieldType: (name: string) => FormulaType | undefined,
  resultType: FormulaType
): FieldFormula {
  if (source.length > 2048) throw new Error('Formula is too long')
  const tokens: string[] = []
  const input = source.trim()
  const pattern = new RegExp(TOKEN)
  while (pattern.lastIndex < input.length) {
    const match = pattern.exec(input)
    if (match === null) throw new Error('Invalid formula syntax')
    tokens.push(match[1] ?? match[2] ?? match[3] ?? match[4])
    if (tokens.length > 256) throw new Error('Formula has too many terms')
  }

  const dependencies = new Set<string>()
  let cursor = 0

  function expect (delimiter: '(' | ')'): void {
    if (tokens[cursor++] !== delimiter) throw new Error(`Expected ${delimiter}`)
  }

  function call (name: string): Expression {
    expect('(')
    const args: Expression[] = [parse()]
    while (tokens[cursor] === ',') {
      cursor++
      args.push(parse())
    }
    expect(')')
    if (name === 'if') {
      const [test, yes, no] = args
      if (args.length !== 3 || test.type !== 'boolean' || yes.type !== no.type) {
        throw new Error('if requires a condition and two results of the same type')
      }
      return {
        type: yes.type,
        compute: (read) => {
          const value = test.compute(read)
          return value === undefined ? undefined : (value ? yes : no).compute(read)
        }
      }
    }
    if (name !== 'concat') throw new Error('Unknown function')
    return {
      type: 'string',
      compute: (read) => {
        const values = args.map((arg) => arg.compute(read))
        return values.includes(undefined) ? undefined : values.join('')
      }
    }
  }

  function term (): Expression {
    const token = tokens[cursor++]
    if (token === '(') {
      const expr = parse()
      expect(')')
      return expr
    }
    if (token === '-') {
      const operand = term()
      if (operand.type !== 'number') throw new Error('Unary minus requires a number')
      return { type: 'number', compute: (read) => formulaValue(-Number(operand.compute(read))) }
    }
    if (token === undefined) throw new Error('Expected a field or a value')
    if (token.startsWith('"')) {
      try {
        const value: string = JSON.parse(token)
        return { type: 'string', compute: () => value }
      } catch {
        throw new SyntaxError('Invalid string literal in formula')
      }
    }
    if (/^\d/.test(token)) {
      const value = Number(token)
      if (!Number.isFinite(value)) throw new Error('Number is outside the supported range')
      return { type: 'number', compute: () => value }
    }
    if (token === 'true' || token === 'false') return { type: 'boolean', compute: () => token === 'true' }
    if (tokens[cursor] === '(') return call(token)
    const type = getFieldType(token)
    if (type === undefined) throw new Error('Unknown or unsupported field')
    dependencies.add(token)
    return {
      type,
      compute: (read) => {
        const value = read(token)
        switch (type) {
          case 'string':
            return typeof value === 'string' ? value : undefined
          case 'number':
            return typeof value === 'number' ? value : undefined
          case 'boolean':
            return typeof value === 'boolean' ? value : undefined
        }
      }
    }
  }

  function parse (minimum = 1): Expression {
    let left = term()
    while (true) {
      const operator = tokens[cursor]
      const precedence = PRECEDENCE.get(operator)
      if (precedence === undefined || precedence < minimum) return left
      cursor++
      const right = parse(precedence + 1)
      left = binary(operator, left, right, precedence >= 3)
    }
  }

  const expression = parse()
  if (cursor !== tokens.length) throw new Error('Unexpected term in formula')
  if (expression.type !== resultType) throw new Error(`The formula must return ${resultType}`)
  return { type: expression.type, evaluate: expression.compute, dependencies }
}

function binary (operator: string, left: Expression, right: Expression, arithmetic: boolean): Expression {
  if (
    left.type !== right.type ||
    (arithmetic && left.type !== 'number') ||
    (left.type === 'boolean' && operator !== '==' && operator !== '!=')
  ) {
    throw new Error(`Incompatible operands for ${operator}`)
  }
  return {
    type: arithmetic ? 'number' : 'boolean',
    compute: (read) => {
      const a = left.compute(read)
      const b = right.compute(read)
      if (a === undefined || b === undefined) return
      switch (operator) {
        case '+':
          return formulaValue(Number(a) + Number(b))
        case '-':
          return formulaValue(Number(a) - Number(b))
        case '*':
          return formulaValue(Number(a) * Number(b))
        case '/':
          return formulaValue(Number(a) / Number(b))
        case '==':
          return a === b
        case '!=':
          return a !== b
        case '<':
          return a < b
        case '<=':
          return a <= b
        case '>':
          return a > b
        case '>=':
          return a >= b
      }
    }
  }
}

/** Validates formula dependencies and returns formulas in dependency order. */
export function compileFieldFormulas (
  attributes: ReadonlyMap<string, AnyAttribute>,
  ignoreInvalid = false,
  roots: Iterable<string> = attributes.keys()
): Map<string, FieldFormula> {
  const compiled = new Map<string, FieldFormula>()
  const visiting = new Set<string>()
  function visit (name: string): void {
    const attr = attributes.get(name)
    if (attr?.formula == null || compiled.has(name)) return
    if (visiting.has(name)) throw new Error(`Circular formula dependency: ${name}`)
    const result = formulaType(attr.type)
    if (result === undefined || attr.type._class === core.class.EnumOf) {
      throw new Error(`Unsupported formula result field: ${name}`)
    }
    visiting.add(name)
    try {
      const formula = compileFieldFormula(
        attr.formula,
        (key) => {
          const input = attributes.get(key)
          return input === undefined ? undefined : formulaType(input.type)
        },
        result
      )
      for (const dependency of formula.dependencies) visit(dependency)
      compiled.set(name, formula)
    } finally {
      visiting.delete(name)
    }
  }
  for (const key of roots) {
    try {
      visit(key)
    } catch (error) {
      if (!ignoreInvalid) throw error
    }
  }
  return compiled
}
