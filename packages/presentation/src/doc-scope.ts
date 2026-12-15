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

import contact, { getGuestScopedAccounts, type GuestPeopleScope } from '@hcengineering/contact'
import core, {
  type Class,
  type Client,
  type Doc,
  type DocumentQuery,
  getCurrentAccount,
  type Hierarchy,
  isGuestRole,
  type Ref,
  type Space
} from '@hcengineering/core'
import type { DocScope } from '@hcengineering/ui'
import { isPeopleListQuery, restrictPeopleQuery } from './doc-scope-query'

function isDerived (hierarchy: Hierarchy, _class: Ref<Class<Doc>>, base: Ref<Class<Doc>>): boolean {
  try {
    return hierarchy.isDerived(_class, base)
  } catch {
    // An unknown class, e.g. removed from the model
    return false
  }
}

/**
 * Tells if the result of the query depends on the scope it is made in (see `DocScope`).
 *
 * For now these are only the lists of people offered to guests: a guest is offered the people related to the
 * place it works in, not everybody it is allowed to see. Any picker, filter or list made with `createQuery`
 * gets this without knowing about guests.
 */
export function isDocScopeQuery (hierarchy: Hierarchy, _class: Ref<Class<Doc>>, query: DocumentQuery<Doc>): boolean {
  const account = getCurrentAccount()
  if (account == null || !isGuestRole(account.role)) return false
  return isDerived(hierarchy, _class, contact.class.Person) && isPeopleListQuery(query)
}

async function getScopeSpace (client: Client, scope: DocScope): Promise<Ref<Space> | undefined> {
  if (scope.space !== undefined) return scope.space
  if (scope.objectId === undefined || scope.objectClass === undefined) return undefined
  const hierarchy = client.getHierarchy()
  if (!hierarchy.hasClass(scope.objectClass)) return undefined
  if (isDerived(hierarchy, scope.objectClass, core.class.Space)) return scope.objectId as Ref<Space>
  const doc = await client.findOne(scope.objectClass, { _id: scope.objectId })
  return doc?.space
}

/**
 * Narrows a query matching `isDocScopeQuery` to the scope.
 *
 * The people are resolved by `getGuestScopedAccounts`: the guest, members and owners of the space and
 * collaborators of the object. The query is returned as is when there is nothing to narrow by, so the list
 * stays limited by the server only.
 */
export async function narrowQueryByDocScope<T extends Doc> (
  client: Client,
  scope: DocScope,
  query: DocumentQuery<T>
): Promise<DocumentQuery<T>> {
  const accounts = await getGuestScopedAccounts(client, await getGuestPeopleScope(client, scope))
  return accounts !== undefined ? restrictPeopleQuery(query, accounts) : query
}

/**
 * The scope in the form `getGuestScopedAccounts` and `getGuestScopedEmployees` take: with the space resolved
 * when only the object is known. Undefined when the current account is not a guest, so nothing is narrowed.
 */
export async function getGuestPeopleScope (
  client: Client,
  scope: DocScope | undefined
): Promise<GuestPeopleScope | undefined> {
  if (scope === undefined) return undefined
  const account = getCurrentAccount()
  if (account == null || !isGuestRole(account.role)) return undefined
  return { space: await getScopeSpace(client, scope), objectId: scope.objectId }
}
