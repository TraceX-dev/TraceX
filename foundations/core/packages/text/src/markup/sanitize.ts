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
export type ContentSchema = Schema

type Outcome = { resolved: true, to: unknown } | { resolved: false }

/** @public */
export type AttrCheck = { valid: true } | ({ valid: false } & Outcome)

/**
 * An attribute value the schema rejects. `resolved: false` values are only reported and left as
 * they are (see `checkAttribute`).
 *
 * @public
 */
export type AttrIssue = { attr: string, from: unknown } & Outcome

/** @public */
export interface AttrOwner {
  /** Position in the document, e.g. `table[2]/tableRow[0]/tableCell[1]`; for a mark, of its text node. */
  path: string
  /** Node or mark type name. */
  type: string
  mark: boolean
}

/** @public */
export type AttrFix = AttrOwner & AttrIssue

type AttrSpecs = Readonly<Record<string, AttributeSpec>>
type Attrs = Readonly<Record<string, unknown>>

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
export interface ValidatedSpecs {
  nodes: ReadonlyMap<string, AttrSpecs>
  marks: ReadonlyMap<string, AttrSpecs>
}

const validatedSpecs = new WeakMap<Schema, ValidatedSpecs>()

function onlyValidated (types: Record<string, { spec: { attrs?: AttrSpecs } }>): Map<string, AttrSpecs> {
  const result = new Map<string, AttrSpecs>()
  for (const [name, type] of Object.entries(types)) {
    const specs = Object.entries(type.spec.attrs ?? {}).filter(([, spec]) => spec.validate !== undefined)
    if (specs.length > 0) result.set(name, Object.fromEntries(specs))
  }
  return result
}

/**
 * Attribute specs that have a validator, by node and mark type. Types without any are absent, so
 * a document walk can skip them without reading their attributes.
 *
 * @public
 */
export function validatedAttrSpecs (schema: Schema): ValidatedSpecs {
  let specs = validatedSpecs.get(schema)
  if (specs === undefined) {
    specs = { nodes: onlyValidated(schema.nodes), marks: onlyValidated(schema.marks) }
    validatedSpecs.set(schema, specs)
  }
  return specs
}

/** @public */
export function findAttrIssues (specs: AttrSpecs | undefined, attrs: Attrs | null | undefined): AttrIssue[] {
  if (specs === undefined || attrs == null) return []
  const issues: AttrIssue[] = []
  for (const [attr, from] of Object.entries(attrs)) {
    if (!Object.hasOwn(specs, attr)) continue
    const check = checkAttribute(specs[attr], from)
    if (check.valid) continue
    issues.push(check.resolved ? { attr, from, resolved: true, to: check.to } : { attr, from, resolved: false })
  }
  return issues
}

/**
 * A copy of the attributes with the resolved issues applied, or `undefined` when nothing changes.
 *
 * @public
 */
export function repairedAttrs (attrs: Attrs, issues: AttrIssue[]): Record<string, unknown> | undefined {
  let repaired: Record<string, unknown> | undefined
  for (const issue of issues) {
    if (!issue.resolved) continue
    repaired ??= { ...attrs }
    repaired[issue.attr] = issue.to
  }
  return repaired
}

/** @public */
export function childPath (path: string, type: string, index: number): string {
  return `${path === '' ? '' : path + '/'}${type}[${index}]`
}

/**
 * Returns a copy of the markup with attribute values the schema rejects replaced
 * (see `checkAttribute`). Unknown node types, marks and attributes are left untouched.
 * The input is not modified; unchanged subtrees are shared.
 *
 * @public
 */
export function sanitizeMarkupJSON (json: MarkupNode, schema: Schema): { json: MarkupNode, fixes: AttrFix[] } {
  const specs = validatedAttrSpecs(schema)
  const fixes: AttrFix[] = []

  const repair = (owner: AttrOwner, attrs: Attrs | undefined): Record<string, unknown> | undefined => {
    const typeSpecs = (owner.mark ? specs.marks : specs.nodes).get(owner.type)
    const issues = findAttrIssues(typeSpecs, attrs)
    for (const issue of issues) fixes.push({ ...owner, ...issue })
    return attrs != null ? repairedAttrs(attrs, issues) : undefined
  }

  const visitMarks = (marks: MarkupMark[], path: string): MarkupMark[] => {
    let changed = false
    const result = marks.map((mark) => {
      const attrs = repair({ path, type: mark.type, mark: true }, mark.attrs)
      if (attrs === undefined) return mark
      changed = true
      return { ...mark, attrs }
    })
    return changed ? result : marks
  }

  const visit = (node: MarkupNode, path: string): MarkupNode => {
    let result = node
    const attrs = repair({ path, type: node.type, mark: false }, node.attrs)
    if (attrs !== undefined) result = { ...result, attrs: attrs as MarkupNode['attrs'] }

    if (node.marks !== undefined) {
      const marks = visitMarks(node.marks, path)
      if (marks !== node.marks) result = { ...result, marks }
    }

    if (node.content !== undefined) {
      let changed = false
      const content = node.content.map((child, index) => {
        const next = visit(child, childPath(path, child.type, index))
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
 * One fix for logs and reports, without its position: `tableCell.textAlign: "start" -> null`.
 *
 * @public
 */
export function describeAttrFix (fix: AttrFix): string {
  return `${fix.type}.${fix.attr}: ${printable(fix.from)} -> ${fix.resolved ? printable(fix.to) : 'unresolved'}`
}

/**
 * Groups fixes for logs and reports: `"tableCell.textAlign: \"start\" -> null" => 3`.
 *
 * @public
 */
export function summarizeAttrFixes (fixes: AttrFix[]): Record<string, number> {
  const summary: Record<string, number> = {}
  for (const fix of fixes) {
    const key = describeAttrFix(fix)
    summary[key] = (summary[key] ?? 0) + 1
  }
  return summary
}
