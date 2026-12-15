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

import { getContext, setContext } from 'svelte'
import { derived, writable } from 'svelte/store'
import {
  type DocScope,
  type DocScopeStore,
  isEmptyScope,
  isSameScope,
  markElement,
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
  claim: (store: DocScopeStore) => void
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
  // The outermost provider of a popup (e.g. a create dialog) declares the scope of the whole popup
  getContext<DocScopeHost | undefined>(hostContextKey)?.claim(store)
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
 * For a popup root: the content gets the scope of the opener until a component inside declares its own.
 * The action marks the root element. Must be called during component initialization.
 * @public
 */
export function hostDocScope (inherited: DocScopeStore | undefined): {
  action: (node: HTMLElement) => { destroy: () => void }
} {
  let store = inherited
  let node: HTMLElement | undefined
  let mark: { destroy: () => void } | undefined
  const apply = (): void => {
    mark?.destroy()
    mark = node !== undefined && store !== undefined ? markElement(node, store) : undefined
  }
  if (inherited !== undefined) setContext(contextKey, inherited)
  let claimed = false
  const host: DocScopeHost = {
    claim: (own) => {
      // The first provider wins
      if (claimed) return
      claimed = true
      store = own
      apply()
    }
  }
  setContext(hostContextKey, host)
  return {
    action: (element) => {
      node = element
      apply()
      return {
        destroy: () => {
          mark?.destroy()
          mark = undefined
          node = undefined
        }
      }
    }
  }
}

/**
 * Scope of the closest host. Must be called during component initialization.
 * @public
 */
export function getDocScope (): DocScopeStore | undefined {
  return getContext<DocScopeStore | undefined>(contextKey)
}
