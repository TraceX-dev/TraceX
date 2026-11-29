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

import type { Association, Doc, Ref, Relation, WithLookup } from '@hcengineering/core'

/**
 * Parsed descriptor of a relation attribute column key.
 *
 * @public
 */
export interface ParsedRelationAttributeKey {
  associationId: Ref<Association>
  attrName: string
  isDirect: boolean
}

/**
 * Parse a direct relation attribute key (`$relation.<associationId>.<attrName>`) or
 * an association-path relation attribute key (`$associations.<assocId>_<dir>[...].$relation.<attrName>`).
 * Returns the owning association ID and attribute name, or undefined for other keys.
 *
 * @public
 */
export function parseRelationAttributeKey (key: string): ParsedRelationAttributeKey | undefined {
  if (key.startsWith('$relation.')) {
    const parts = key.split('.')
    if (parts.length >= 3 && parts[2] !== 'A' && parts[2] !== 'B') {
      return {
        associationId: parts[1] as Ref<Association>,
        attrName: parts.slice(2).join('.'),
        isDirect: true
      }
    }
    return undefined
  }
  if (key.startsWith('$associations.')) {
    const parts = key.split('.')
    const lastAssocIndex = parts.lastIndexOf('$associations')
    if (lastAssocIndex === -1 || lastAssocIndex + 3 >= parts.length) return undefined
    if (parts[lastAssocIndex + 2] !== '$relation') return undefined
    const fragments = parts[lastAssocIndex + 1].split('_')
    if (fragments.length < 2) return undefined
    return {
      associationId: fragments[0] as Ref<Association>,
      attrName: parts.slice(lastAssocIndex + 3).join('.'),
      isDirect: false
    }
  }
  return undefined
}

/**
 * Resolve all Relation documents referenced by a relation attribute key on a document.
 *
 * @public
 */
export function resolveRelationTargets (doc: Doc, key: string): Relation[] {
  const parsed = parseRelationAttributeKey(key)
  if (parsed === undefined) return []
  if (parsed.isDirect) {
    const rel = (doc as WithLookup<Doc>).$relation
    return rel !== undefined ? [rel] : []
  }
  const parts = key.split('.')
  let current: WithLookup<Doc>[] = [doc]
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === '$associations' && i + 1 < parts.length) {
      const assocKey = parts[i + 1]
      const next: WithLookup<Doc>[] = []
      for (const item of current) {
        const linked = item.$associations?.[assocKey]
        if (Array.isArray(linked)) {
          next.push(...linked)
        }
      }
      current = next
      i++
    }
  }
  const relations: Relation[] = []
  const seen = new Set<string>()
  for (const item of current) {
    if (item.$relation !== undefined && !seen.has(item.$relation._id)) {
      seen.add(item.$relation._id)
      relations.push(item.$relation)
    }
  }
  return relations
}
