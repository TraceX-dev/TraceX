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
import { derived, type Readable, writable } from 'svelte/store'

// The part of the doc scope that works with elements and stores only: it must not import the Svelte runtime,
// because `popups.ts` uses it and is loaded outside of components (and in tests).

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

const attribute = 'data-doc-scope'

// Popups are mounted outside of their opener and lose its Svelte context:
// the scope is found by the closest marked ancestor of the popup anchor.
// Several providers may mark the same element: the last one is in effect, a popup root before the others.
interface ScopeMark {
  store: DocScopeStore
  root: boolean
}
const scopesByElement = new WeakMap<Element, ScopeMark[]>()

export function isSameScope (a: DocScope | undefined, b: DocScope | undefined): boolean {
  return a?.space === b?.space && a?.objectId === b?.objectId && a?.objectClass === b?.objectClass
}

export function isEmptyScope (scope: DocScope | undefined): boolean {
  return scope === undefined || (scope.space === undefined && scope.objectId === undefined)
}

export function withOuter (own: DocScope | undefined, outer: DocScope | undefined): DocScope | undefined {
  if (own === undefined) return outer
  return outer !== undefined ? { ...own, outer } : own
}

/**
 * Scope of a popup: of the first provider inside that declares something (providers are given in the order
 * of their creation, outer ones first), otherwise of the opener.
 * `own` is what a provider declares itself, `scope` is the same with the scopes above it.
 */
export function resolvePopupScope (
  providers: Array<{ own: DocScope | undefined, scope: DocScope | undefined }>,
  inherited: DocScope | undefined
): DocScope | undefined {
  for (const provider of providers) {
    if (provider.own !== undefined) return provider.scope
  }
  return inherited
}

export function markElement (node: Element | null, store: DocScopeStore, root = false): { destroy: () => void } {
  if (node === null) return { destroy: () => {} }
  const marks = scopesByElement.get(node) ?? []
  const mark: ScopeMark = { store, root }
  marks.push(mark)
  scopesByElement.set(node, marks)
  node.setAttribute(attribute, '')
  return {
    destroy: () => {
      const index = marks.indexOf(mark)
      if (index === -1) return
      marks.splice(index, 1)
      if (marks.length === 0 && scopesByElement.get(node) === marks) {
        scopesByElement.delete(node)
        node.removeAttribute(attribute)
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
 * Scope of the closest marked ancestor of the element.
 * @public
 */
export function findDocScope (element: Element | null | undefined): DocScopeStore | undefined {
  const marked = element?.closest?.(`[${attribute}]`)
  if (marked == null) return undefined
  const marks = scopesByElement.get(marked) ?? []
  // The last mark is in effect, the mark of a popup root goes before the others
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i].root) return marks[i].store
  }
  return marks[marks.length - 1]?.store
}
