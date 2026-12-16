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

import { getContext, onDestroy, setContext } from 'svelte'
import { derived, readable, writable } from 'svelte/store'
import {
  type DocScope,
  type DocScopeStore,
  isEmptyScope,
  isSameScope,
  markElement,
  resolvePopupScope,
  withOuter
} from './doc-scope-element'

export { type DocScope, type DocScopeStore, docScopeOf, findDocScope } from './doc-scope-element'

/**
 * @public
 */
export interface DocScopeProvider {
  store: DocScopeStore
  set: (scope: DocScope | undefined) => void
  // Marks the element as the scope root: popups opened from inside inherit the scope
  action: (node: HTMLElement) => { destroy: () => void }
  // For hosts without a root element: put on a hidden child, marks its parent
  parentAction: (node: HTMLElement) => { destroy: () => void }
}

const contextKey = 'doc-scope'
const hostContextKey = 'doc-scope-host'

// A popup root: lets the content declare the scope of the whole popup
interface DocScopeHost {
  // `own` is what the provider declares itself, `store` is the same with the scopes above
  claim: (own: DocScopeStore, store: DocScopeStore) => () => void
}

/**
 * Declares the scope for the content of the current component; while it is empty, the scope of the host above
 * stays in effect. Must be called during component initialization.
 * @public
 */
export function provideDocScope (initial?: DocScope): DocScopeProvider {
  const normalize = (scope: DocScope | undefined): DocScope | undefined => (isEmptyScope(scope) ? undefined : scope)
  let current = normalize(initial)
  const own = writable<DocScope | undefined>(current)
  const parent = getDocScope()
  const store: DocScopeStore =
    parent !== undefined ? derived([own, parent], ([$own, $parent]) => withOuter($own, $parent)) : own
  setContext(contextKey, store)
  // Inside of a popup the scope of the whole popup is taken from its providers, see `hostDocScope`
  const release = getContext<DocScopeHost | undefined>(hostContextKey)?.claim(own, store)
  if (release !== undefined) onDestroy(release)
  setContext(hostContextKey, undefined)
  return {
    store,
    set: (scope) => {
      scope = normalize(scope)
      if (isSameScope(current, scope)) return
      current = scope
      own.set(scope)
    },
    action: (node) => markElement(node, store),
    parentAction: (node) => markElement(node.parentElement, store)
  }
}

/**
 * For a popup root. The content gets the scope of the opener. The popup itself, i.e. the popups opened from
 * any part of it, gets the scope of the first provider inside that declares something (e.g. a create dialog
 * or its space selector), otherwise the scope of the opener. The action marks the root element.
 * Must be called during component initialization.
 * @public
 */
export function hostDocScope (inherited: DocScopeStore | undefined): {
  action: (node: HTMLElement) => { destroy: () => void }
} {
  const none: DocScopeStore = readable(undefined)
  const claims = writable<Array<{ own: DocScopeStore, store: DocScopeStore }>>([])
  const store: DocScopeStore = derived(claims, ($claims, set: (value: DocScope | undefined) => void) => {
    const stores = [...$claims.flatMap((it) => [it.own, it.store]), inherited ?? none]
    return derived(stores, (values) => {
      const providers = $claims.map((_, i) => ({ own: values[2 * i], scope: values[2 * i + 1] }))
      return resolvePopupScope(providers, values[values.length - 1])
    }).subscribe(set)
  })
  if (inherited !== undefined) setContext(contextKey, inherited)
  const host: DocScopeHost = {
    claim: (own, store) => {
      const claim = { own, store }
      claims.update((it) => [...it, claim])
      return () => {
        claims.update((it) => it.filter((c) => c !== claim))
      }
    }
  }
  setContext(hostContextKey, host)
  return { action: (node) => markElement(node, store, true) }
}

/**
 * Scope of the closest host. Must be called during component initialization.
 * @public
 */
export function getDocScope (): DocScopeStore | undefined {
  return getContext<DocScopeStore | undefined>(contextKey)
}
