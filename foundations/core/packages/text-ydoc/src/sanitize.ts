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

import {
  type AttrFix,
  type AttrIssue,
  type AttrOwner,
  type ContentSchema,
  childPath,
  findAttrIssues,
  getDefaultSchema,
  repairedAttrs,
  validatedAttrSpecs
} from '@hcengineering/text'
import { stripHash } from '@hcengineering/text-core'
import { XmlElement as YXmlElement, type XmlFragment as YXmlFragment, XmlText as YXmlText } from 'yjs'

/**
 * Transaction origin of the changes made by `sanitizeYFragment`.
 *
 * @public
 */
export const SANITIZE_ORIGIN = 'content-sanitizer'

/** @public */
export interface SanitizeOptions {
  schema?: ContentSchema
  /** Only report, do not change the document. */
  dryRun?: boolean
}

interface TextOp {
  insert: unknown
  attributes?: Record<string, unknown>
}

/**
 * Replaces stored enum attribute values the editor schema rejects (see `checkAttribute` in
 * `@hcengineering/text`), so documents saved before attribute validation keep opening.
 * Other mismatches are reported with `resolved: false` and left as they are, as are unknown
 * node types, marks and attributes. All changes are applied in one transaction with
 * `SANITIZE_ORIGIN`; a valid document is not touched at all.
 *
 * Paths match the ones `sanitizeMarkupJSON` reports for the same document.
 *
 * @public
 */
export function sanitizeYFragment (fragment: YXmlFragment, options: SanitizeOptions = {}): AttrFix[] {
  const specs = validatedAttrSpecs(options.schema ?? getDefaultSchema())
  const fixes: AttrFix[] = []
  const changes: Array<() => void> = []

  const report = (owner: AttrOwner, issues: AttrIssue[]): void => {
    for (const issue of issues) fixes.push({ ...owner, ...issue })
  }

  /** Returns how many text nodes the Y text stands for: one per run of equal formatting. */
  const visitText = (text: YXmlText, path: string, firstIndex: number): number => {
    const ops: TextOp[] = text.toDelta()
    let offset = 0
    ops.forEach((op, opIndex) => {
      const start = offset
      const length = typeof op.insert === 'string' ? op.insert.length : 1
      offset += length
      for (const [key, value] of Object.entries(op.attributes ?? {})) {
        if (typeof value !== 'object' || value === null) continue
        const type = stripHash(key)
        const attrs: Record<string, unknown> = { ...value }
        const issues = findAttrIssues(specs.marks.get(type), attrs)
        report({ path: childPath(path, 'text', firstIndex + opIndex), type, mark: true }, issues)
        const repaired = repairedAttrs(attrs, issues)
        if (repaired !== undefined) {
          changes.push(() => {
            text.format(start, length, { [key]: repaired })
          })
        }
      }
    })
    return ops.length
  }

  const visit = (parent: YXmlFragment | YXmlElement, path: string): void => {
    let index = 0
    for (const child of parent.toArray()) {
      if (child instanceof YXmlText) {
        index += visitText(child, path, index)
        continue
      }
      if (!(child instanceof YXmlElement)) continue

      const type = child.nodeName
      const owner: AttrOwner = { path: childPath(path, type, index++), type, mark: false }
      const typeSpecs = specs.nodes.get(type)
      if (typeSpecs !== undefined) {
        const issues = findAttrIssues(typeSpecs, child.getAttributes())
        report(owner, issues)
        for (const issue of issues) {
          if (!issue.resolved) continue
          const { attr, to } = issue
          changes.push(() => {
            // y-prosemirror never stores null attributes, a missing one takes the schema default.
            if (to === null || to === typeSpecs[attr].default) child.removeAttribute(attr)
            else child.setAttribute(attr, to as string)
          })
        }
      }
      visit(child, owner.path)
    }
  }

  visit(fragment, '')

  if (options.dryRun !== true && changes.length > 0) {
    fragment.doc?.transact(() => {
      for (const change of changes) change()
    }, SANITIZE_ORIGIN)
  }
  return fixes
}
