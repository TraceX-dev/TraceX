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
const hostContextKey = 'doc-scope-host'

// A place mounted outside of its opener (a popup): lets the content declare the scope for the whole place
interface DocScopeHost {
  claim: (store: DocScopeStore) => void
}
const attribute = 'data-doc-scope'

// Popups are mounted outside of the component tree of their opener, so the Svelte context is lost there.
// The DOM keeps the relation: the scope is found by the closest marked ancestor of the popup anchor.
const scopeByElement = new WeakMap<Element, DocScopeStore>()

function isSameScope (a: DocScope | undefined, b: DocScope | undefined): boolean {
  return a?.space === b?.space && a?.objectId === b?.objectId && a?.objectClass === b?.objectClass
}

function isEmptyScope (scope: DocScope | undefined): boolean {
  return scope === undefined || (scope.space === undefined && scope.objectId === undefined)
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
 * Declares the scope for the content of the current component. Must be called during component initialization.
 *
 * While the component has nothing to declare (no space and no object), the scope of the closest host above
 * stays in effect.
 * @public
 */
export function provideDocScope (initial?: DocScope): DocScopeProvider {
  const normalize = (scope: DocScope | undefined): DocScope | undefined => (isEmptyScope(scope) ? undefined : scope)
  let current = normalize(initial)
  const own = writable<DocScope | undefined>(current)
  const parent = getDocScope()
  const store: DocScopeStore = parent !== undefined ? derived([own, parent], ([$own, $parent]) => $own ?? $parent) : own
  setContext(contextKey, store)
  // The outermost provider inside of a popup, e.g. a create dialog, declares the scope of the whole popup,
  // so pickers opened from any part of it follow the dialog. Providers nested deeper keep to their elements.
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
 * Makes the current component the root of a place mounted outside of its opener, e.g. a popup.
 *
 * The content gets the scope of the opener (`inherited`) until a component inside declares its own with
 * `provideDocScope`. The returned action marks the root element, so nested popups follow the same scope.
 * Must be called during component initialization.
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
      // The first provider wins: it is the outermost one, or the first of the siblings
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
