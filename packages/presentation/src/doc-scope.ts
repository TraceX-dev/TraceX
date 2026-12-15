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
  type AccountUuid,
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
 * Tells if the result of the query depends on its `DocScope`.
 * For now: lists of people for guests, which are narrowed to the people of the scope.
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
 * Narrows a query matching `isDocScopeQuery` to the people of the scope (see `getGuestScopedAccounts`).
 * Returns the query as is when there is nothing to narrow by.
 */
export async function narrowQueryByDocScope<T extends Doc> (
  client: Client,
  scope: DocScope,
  query: DocumentQuery<T>
): Promise<DocumentQuery<T>> {
  const accounts = (await resolveGuestScope(client, scope))?.accounts
  return accounts !== undefined ? restrictPeopleQuery(query, accounts) : query
}

/**
 * The closest scope that gives something to narrow by: the scope itself, otherwise the enclosing ones.
 * E.g. a list row of a document from a system space falls back to the panel the list is shown in.
 */
async function resolveGuestScope (
  client: Client,
  scope: DocScope
): Promise<{ people: GuestPeopleScope, accounts: Set<AccountUuid> } | undefined> {
  for (let current: DocScope | undefined = scope; current !== undefined; current = current.outer) {
    const people: GuestPeopleScope = { space: await getScopeSpace(client, current), objectId: current.objectId }
    const accounts = await getGuestScopedAccounts(client, people)
    if (accounts !== undefined) return { people, accounts }
  }
  return undefined
}

/**
 * The scope for `getGuestScopedAccounts`, with the space resolved by the object. Undefined for non-guests
 * and when there is nothing to narrow by.
 */
export async function getGuestPeopleScope (
  client: Client,
  scope: DocScope | undefined
): Promise<GuestPeopleScope | undefined> {
  if (scope === undefined) return undefined
  const account = getCurrentAccount()
  if (account == null || !isGuestRole(account.role)) return undefined
  return (await resolveGuestScope(client, scope))?.people
}
