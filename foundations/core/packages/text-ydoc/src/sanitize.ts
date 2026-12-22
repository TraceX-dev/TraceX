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

import { type AttrFix, fixAttributes, getDefaultSchema } from '@hcengineering/text'
import { stripHash } from '@hcengineering/text-core'
import { XmlElement as YXmlElement, type XmlFragment as YXmlFragment, XmlText as YXmlText } from 'yjs'

type Schema = ReturnType<typeof getDefaultSchema>

/** Transaction origin of the changes made by `sanitizeYFragment`. */
export const SANITIZE_ORIGIN = 'content-sanitizer'

/** @public */
export interface SanitizeOptions {
  schema?: Schema
  /** Only report, do not change the document. */
  dryRun?: boolean
}

/**
 * Replaces stored enum attribute values the editor schema rejects (see `checkAttribute` in
 * `@hcengineering/text`), so documents saved before attribute validation keep opening.
 * Other mismatches are reported with `resolved: false` and left as they are, as are unknown
 * node types, marks and attributes. All changes are applied in
 * one transaction with `SANITIZE_ORIGIN`; a valid document is not touched at all.
 *
 * @public
 */
export function sanitizeYFragment (fragment: YXmlFragment, options: SanitizeOptions = {}): AttrFix[] {
  const schema = options.schema ?? getDefaultSchema()
  const fixes: AttrFix[] = []
  const changes: Array<() => void> = []

  const visitText = (text: YXmlText, path: string): void => {
    let offset = 0
    for (const op of text.toDelta() as Array<{ insert: unknown, attributes?: Record<string, unknown> }>) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1
      for (const [key, value] of Object.entries(op.attributes ?? {})) {
        const type = stripHash(key)
        if (typeof value !== 'object' || value === null) continue
        const attrs = fixAttributes(
          schema.marks[type]?.spec.attrs,
          value as Record<string, unknown>,
          (attr, from, check) => {
            fixes.push({
              path,
              type,
              mark: true,
              attr,
              from,
              to: check.resolved ? check.to : undefined,
              resolved: check.resolved
            })
          }
        )
        if (attrs !== undefined) {
          const index = offset
          changes.push(() => {
            text.format(index, length, { [key]: attrs })
          })
        }
      }
      offset += length
    }
  }

  const visit = (parent: YXmlFragment | YXmlElement, path: string): void => {
    parent.toArray().forEach((child, index) => {
      if (child instanceof YXmlText) {
        visitText(child, path)
      } else if (child instanceof YXmlElement) {
        const childPath = `${path === '' ? '' : path + '/'}${child.nodeName}[${index}]`
        const specs = schema.nodes[child.nodeName]?.spec.attrs
        fixAttributes(specs, child.getAttributes(), (attr, from, check) => {
          fixes.push({
            path: childPath,
            type: child.nodeName,
            mark: false,
            attr,
            from,
            to: check.resolved ? check.to : undefined,
            resolved: check.resolved
          })
          if (!check.resolved) return
          changes.push(() => {
            // y-prosemirror never stores null attributes, a missing one takes the schema default.
            if (check.to === null || check.to === specs?.[attr]?.default) child.removeAttribute(attr)
            else child.setAttribute(attr, check.to as any)
          })
        })
        visit(child, childPath)
      }
    })
  }

  visit(fragment, '')

  if (options.dryRun !== true && changes.length > 0) {
    const apply = (): void => {
      changes.forEach((change) => {
        change()
      })
    }
    if (fragment.doc !== null) fragment.doc.transact(apply, SANITIZE_ORIGIN)
    else apply()
  }
  return fixes
}
