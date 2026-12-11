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

import type { AnyAttribute, Doc } from './classes'
import { Hierarchy } from './hierarchy'
import { getObjectValue } from './objvalue'
import { matchQuery } from './query'

/** Check a field's optional query against the card or its current form values. */
export function isAttributeVisible (hierarchy: Hierarchy, attribute: AnyAttribute, doc: Doc): boolean {
  return (
    attribute.visibleIf == null ||
    matchQuery([Hierarchy.toDoc(doc)], attribute.visibleIf, attribute.attributeOf, hierarchy).length > 0
  )
}

/** Check a field path using the documents that own its fields. */
export function isAttributePathVisible (hierarchy: Hierarchy, doc: Doc, key: string, attribute?: AnyAttribute): boolean {
  if (key.startsWith('$lookup.') || key.startsWith('$associations.')) {
    const [scope, field, ...path] = key.split('.')
    if (scope === '$lookup' && !isAttributePathVisible(hierarchy, doc, field)) return false
    if (path.length === 0) return true

    const target: Doc | Doc[] | undefined = getObjectValue(`${scope}.${field}`, doc)
    const targets = Array.isArray(target) ? target : [target]
    return targets.every((item) =>
      item != null ? isAttributePathVisible(hierarchy, item, path.join('.'), attribute) : attribute?.visibleIf == null
    )
  }
  if (key.startsWith('$relation.')) {
    const relation: Doc | undefined = getObjectValue('$relation', doc)
    const field = attribute?.name ?? key.slice(key.lastIndexOf('.') + 1)
    return relation != null
      ? isAttributePathVisible(hierarchy, relation, field, attribute)
      : attribute?.visibleIf == null
  }

  const field = attribute ?? (key !== '' ? hierarchy.findAttribute(doc._class, key) : undefined)
  return field === undefined || isAttributeVisible(hierarchy, field, doc)
}
