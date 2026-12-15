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
import { type Readable, writable } from 'svelte/store'

/**
 * The document or space a part of the UI works with: an opened document, a list of a space, a create dialog.
 *
 * It is declared once by the component that hosts the content (see `provideDocScope`) and is picked up by
 * everything rendered inside, popups included, without passing it through props. Queries use it to narrow
 * what is offered to the user, e.g. the people a guest may pick.
 * @public
 */
export interface DocScope {
  space?: Ref<Space>
  objectId?: Ref<Doc>
  objectClass?: Ref<Class<Doc>>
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
  /**
   * Marks the element as the root of the scope, so popups opened from inside of it inherit the scope.
   */
  action: (node: HTMLElement) => { destroy: () => void }
  /**
   * The same for hosts without a root element: put on a hidden child, marks its parent element.
   */
  parentAction: (node: HTMLElement) => { destroy: () => void }
}

const contextKey = 'doc-scope'
const attribute = 'data-doc-scope'

// Popups are mounted outside of the component tree of their opener, so the Svelte context is lost there.
// The DOM keeps the relation: the scope is found by the closest marked ancestor of the popup anchor.
const scopeByElement = new WeakMap<Element, DocScopeStore>()

function isSameScope (a: DocScope | undefined, b: DocScope | undefined): boolean {
  return a?.space === b?.space && a?.objectId === b?.objectId && a?.objectClass === b?.objectClass
}

function markElement (node: Element | null, store: DocScopeStore): { destroy: () => void } {
  if (node === null) return { destroy: () => {} }
  const previous = scopeByElement.get(node)
  scopeByElement.set(node, store)
  node.setAttribute(attribute, '')
  return {
    destroy: () => {
      if (scopeByElement.get(node) !== store) return
      if (previous !== undefined) {
        scopeByElement.set(node, previous)
      } else {
        scopeByElement.delete(node)
        node.removeAttribute(attribute)
      }
    }
  }
}

/**
 * Marks the element as the root of an already existing scope, see `DocScopeProvider.action`.
 * @public
 */
export function docScopeRoot (node: HTMLElement, store: DocScopeStore | undefined): { destroy: () => void } {
  return store !== undefined ? markElement(node, store) : { destroy: () => {} }
}

/**
 * Declares the scope for the content of the current component. Must be called during component initialization.
 * @public
 */
export function provideDocScope (initial?: DocScope): DocScopeProvider {
  const store = writable<DocScope | undefined>(initial)
  let current = initial
  setContext(contextKey, store)
  return {
    store,
    set: (scope) => {
      if (isSameScope(current, scope)) return
      current = scope
      store.set(scope)
    },
    action: (node) => markElement(node, store),
    parentAction: (node) => markElement(node.parentElement, store)
  }
}

/**
 * Passes an existing scope to the content of the current component, e.g. to a popup.
 * Must be called during component initialization.
 * @public
 */
export function restoreDocScope (store: DocScopeStore | undefined): void {
  if (store !== undefined) setContext(contextKey, store)
}

/**
 * Scope declared by the closest host component. Must be called during component initialization.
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
  return root != null ? scopeByElement.get(root) : undefined
}
