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

import type { MarkupMark, MarkupNode } from '@hcengineering/text-core'
import type { AttributeSpec, Schema } from '@tiptap/pm/model'
import { coerceEnum, isEnumValidator } from '../nodes/utils'

/** @public */
export interface AttrFix {
  /** Position of the node, e.g. `table[2]/tableRow[0]/tableCell[1]`. */
  path: string
  /** Node or mark type name. */
  type: string
  mark: boolean
  attr: string
  from: unknown
  /** `undefined` when the value cannot be repaired. */
  to: unknown
  /** False for values that are only reported and left as they are (see `checkAttribute`). */
  resolved: boolean
}

/** @public */
export type AttrCheck =
  { valid: true } | { valid: false, resolved: true, to: unknown } | { valid: false, resolved: false }

function isValid (spec: AttributeSpec, value: unknown): boolean {
  const validate = spec.validate
  if (validate === undefined) return true
  if (typeof validate === 'string') {
    // Same rule as ProseMirror's compiled string validators.
    return validate.split('|').includes(value === null ? 'null' : typeof value)
  }
  try {
    validate(value)
    return true
  } catch {
    return false
  }
}

/**
 * Checks a stored attribute value against its schema spec.
 *
 * Only enum attributes get a replacement: the value it is an alias or other spelling of, else the
 * attribute default. Other mismatches (e.g. a wrong type) are reported but not repaired: schemas
 * differ in how strictly they type attributes, and resetting such a value could lose data.
 *
 * @public
 */
export function checkAttribute (spec: AttributeSpec, value: unknown): AttrCheck {
  if (isValid(spec, value)) return { valid: true }
  if (!isEnumValidator(spec.validate)) return { valid: false, resolved: false }
  const coerced = coerceEnum(value, spec.validate.values, spec.validate.aliases)
  if (coerced !== null) return { valid: false, resolved: true, to: coerced }
  if (Object.hasOwn(spec, 'default') && isValid(spec, spec.default)) {
    return { valid: false, resolved: true, to: spec.default }
  }
  return { valid: false, resolved: false }
}

/** @public */
export function fixAttributes (
  specs: Readonly<Record<string, AttributeSpec>> | undefined,
  attrs: Readonly<Record<string, unknown>> | undefined,
  report: (attr: string, from: unknown, check: Exclude<AttrCheck, { valid: true }>) => void
): Record<string, unknown> | undefined {
  if (specs === undefined || attrs === undefined || attrs === null) return undefined
  let fixed: Record<string, unknown> | undefined
  for (const [attr, value] of Object.entries(attrs)) {
    if (!Object.hasOwn(specs, attr)) continue
    const check = checkAttribute(specs[attr], value)
    if (check.valid) continue
    report(attr, value, check)
    if (check.resolved) {
      fixed ??= { ...attrs }
      fixed[attr] = check.to
    }
  }
  return fixed
}

/**
 * Returns a copy of the markup with attribute values the schema rejects replaced
 * (see `checkAttribute`). Unknown node types, marks and attributes are left untouched.
 * The input is not modified; unchanged subtrees are shared.
 *
 * @public
 */
export function sanitizeMarkupJSON (json: MarkupNode, schema: Schema): { json: MarkupNode, fixes: AttrFix[] } {
  const fixes: AttrFix[] = []

  const visitMarks = (marks: MarkupMark[] | undefined, path: string): MarkupMark[] | undefined => {
    if (marks === undefined) return undefined
    let changed = false
    const result = marks.map((mark) => {
      const attrs = fixAttributes(schema.marks[mark.type]?.spec.attrs, mark.attrs, (attr, from, check) => {
        fixes.push({
          path,
          type: mark.type,
          mark: true,
          attr,
          from,
          to: check.resolved ? check.to : undefined,
          resolved: check.resolved
        })
      })
      if (attrs === undefined) return mark
      changed = true
      return { ...mark, attrs }
    })
    return changed ? result : marks
  }

  const visit = (node: MarkupNode, path: string): MarkupNode => {
    let result = node
    const attrs = fixAttributes(schema.nodes[node.type]?.spec.attrs, node.attrs, (attr, from, check) => {
      fixes.push({
        path,
        type: node.type,
        mark: false,
        attr,
        from,
        to: check.resolved ? check.to : undefined,
        resolved: check.resolved
      })
    })
    if (attrs !== undefined) result = { ...result, attrs: attrs as MarkupNode['attrs'] }

    const marks = visitMarks(node.marks, path)
    if (marks !== node.marks) result = { ...result, marks }

    if (node.content !== undefined) {
      let changed = false
      const content = node.content.map((child, index) => {
        const next = visit(child, `${path === '' ? '' : path + '/'}${child.type}[${index}]`)
        if (next !== child) changed = true
        return next
      })
      if (changed) result = { ...result, content }
    }
    return result
  }

  return { json: visit(json, ''), fixes }
}

const MAX_LOGGED_VALUE = 40

// Stored values can be long or hold user data, so only a short prefix gets into logs.
function printable (value: unknown): string {
  const text = JSON.stringify(value) ?? typeof value
  return text.length > MAX_LOGGED_VALUE ? `${text.slice(0, MAX_LOGGED_VALUE)}…` : text
}

/**
 * Groups fixes for logs and reports: `"tableCell.textAlign: \"start\" -> null" => 3`.
 *
 * @public
 */
export function summarizeAttrFixes (fixes: AttrFix[]): Record<string, number> {
  const summary: Record<string, number> = {}
  for (const fix of fixes) {
    const to = fix.resolved ? printable(fix.to ?? null) : 'unresolved'
    const key = `${fix.type}.${fix.attr}: ${printable(fix.from)} -> ${to}`
    summary[key] = (summary[key] ?? 0) + 1
  }
  return summary
}
