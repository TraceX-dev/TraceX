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

import type { Class, Doc, Ref, Space } from '@hcengineering/core'
import { getContext, setContext } from 'svelte'
import { derived, type Readable, writable } from 'svelte/store'

/**
 * The document or space a part of the UI works with. Declared by the hosting component (`provideDocScope`)
 * and seen by everything inside, popups included; queries use it to narrow what is offered to the user.
 * @public
 */
export interface DocScope {
  space?: Ref<Space>
  objectId?: Ref<Doc>
  objectClass?: Ref<Class<Doc>>
  // Scope of the enclosing host: used when this one gives nothing to narrow by
  outer?: DocScope
}

/**
 * @public
 */
export type DocScopeStore = Readable<DocScope | undefined>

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
const attribute = 'data-doc-scope'

// A popup root: lets the content declare the scope of the whole popup
interface DocScopeHost {
  claim: (store: DocScopeStore) => void
}

// Popups are mounted outside of their opener and lose its Svelte context:
// the scope is found by the closest marked ancestor of the popup anchor.
// Several providers may mark the same element: the last one is in effect.
const scopesByElement = new WeakMap<Element, DocScopeStore[]>()

function isSameScope (a: DocScope | undefined, b: DocScope | undefined): boolean {
  return a?.space === b?.space && a?.objectId === b?.objectId && a?.objectClass === b?.objectClass
}

function isEmptyScope (scope: DocScope | undefined): boolean {
  return scope === undefined || (scope.space === undefined && scope.objectId === undefined)
}

function withOuter (own: DocScope | undefined, outer: DocScope | undefined): DocScope | undefined {
  if (own === undefined) return outer
  return outer !== undefined ? { ...own, outer } : own
}

function markElement (node: Element | null, store: DocScopeStore): { destroy: () => void } {
  if (node === null) return { destroy: () => {} }
  const stores = scopesByElement.get(node) ?? []
  stores.push(store)
  scopesByElement.set(node, stores)
  node.setAttribute(attribute, '')
  return {
    destroy: () => {
      const index = stores.lastIndexOf(store)
      if (index === -1) return
      stores.splice(index, 1)
      if (stores.length === 0 && scopesByElement.get(node) === stores) {
        scopesByElement.delete(node)
        node.removeAttribute(attribute)
      }
    }
  }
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
 * Action declaring the scope of a single element, e.g. a row of a list: popups opened from it get the scope.
 * @public
 */
export function docScopeOf (
  node: HTMLElement,
  scope: DocScope | undefined
): { update: (scope: DocScope | undefined) => void, destroy: () => void } {
  let current = isEmptyScope(scope) ? undefined : scope
  const own = writable<DocScope | undefined>(current)
  // The enclosing scope is looked up on subscription: hosts above may be marked after the element is mounted
  const store: DocScopeStore = {
    subscribe: (run, invalidate) => {
      const outer = findDocScope(node.parentElement)
      const result: DocScopeStore =
        outer !== undefined ? derived([own, outer], ([$own, $outer]) => withOuter($own, $outer)) : own
      return result.subscribe(run, invalidate)
    }
  }
  const mark = markElement(node, store)
  return {
    update: (scope) => {
      scope = isEmptyScope(scope) ? undefined : scope
      if (isSameScope(current, scope)) return
      current = scope
      own.set(scope)
    },
    destroy: mark.destroy
  }
}

/**
 * Scope of the closest host. Must be called during component initialization.
 * @public
 */
export function getDocScope (): DocScopeStore | undefined {
  return getContext<DocScopeStore | undefined>(contextKey)
}

/**
 * Scope of the closest marked ancestor of the element.
 * @public
 */
export function findDocScope (element: Element | null | undefined): DocScopeStore | undefined {
  const root = element?.closest?.(`[${attribute}]`)
  return root != null ? scopesByElement.get(root)?.at(-1) : undefined
}
