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

import { type Doc, Hierarchy, isAttributeVisible } from '@hcengineering/core'
import type { ContextId } from '@hcengineering/process'
import type { ResolvedUserResult } from './selection-space'

export function getVisibleResults (
  results: ResolvedUserResult[],
  values: Record<ContextId, unknown>,
  hierarchy: Hierarchy,
  doc: Doc
): ResolvedUserResult[] {
  if (!results.some(({ attribute }) => attribute?.visibleIf != null)) return results

  const draft = { ...Hierarchy.toDoc(doc) }
  for (const { attribute, _id } of results) {
    if (attribute === undefined) continue
    const { attributeOf, name } = attribute
    const value = values[_id]
    if (hierarchy.isMixin(attributeOf)) {
      const mixin = Reflect.get(draft, attributeOf)
      Object.assign(draft, { [attributeOf]: { ...mixin, [name]: value } })
    } else {
      Object.assign(draft, { [name]: value })
    }
  }
  return results.filter(({ attribute }) => attribute === undefined || isAttributeVisible(hierarchy, attribute, draft))
}
