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

import type { AccountUuid, Doc, DocumentQuery } from '@hcengineering/core'

/**
 * A query that lists people, in contrast to a query for known ones (by `_id` or `personUuid`), which resolves
 * people already referenced from somewhere, e.g. the current value of a picker, and must not be narrowed.
 */
export function isPeopleListQuery (query: DocumentQuery<Doc>): boolean {
  const { _id, personUuid } = query as Record<string, unknown>
  if (typeof _id === 'string' || typeof personUuid === 'string') return false
  // An explicit set of documents is the choice of the caller
  if (_id !== null && typeof _id === 'object' && Array.isArray((_id as Record<string, unknown>).$in)) return false
  return true
}

/**
 * Limits a query for people to the given accounts, keeping the conditions the query already has.
 */
export function restrictPeopleQuery<T extends Doc> (
  query: DocumentQuery<T>,
  accounts: Iterable<AccountUuid>
): DocumentQuery<T> {
  const allowed = new Set<string>(accounts)
  const existing = (query as Record<string, unknown>).personUuid
  let personUuid: Record<string, unknown>
  if (existing !== null && typeof existing === 'object') {
    const operators = existing as Record<string, unknown>
    const requested = operators.$in
    personUuid = {
      ...operators,
      $in: Array.isArray(requested)
        ? requested.filter((it) => typeof it === 'string' && allowed.has(it))
        : Array.from(allowed)
    }
  } else {
    personUuid = { $in: Array.from(allowed) }
  }
  return { ...query, personUuid }
}
