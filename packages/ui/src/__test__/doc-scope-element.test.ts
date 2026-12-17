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

import type { Doc, Ref, Space } from '@hcengineering/core'
import {
  type DocScope,
  type DocScopeStore,
  findDocScope,
  isEmptyScope,
  isSameScope,
  markElement,
  resolvePopupScope,
  withOuter
} from '../doc-scope-element'

// svelte/store ships as ESM only, which Jest cannot load here. The tested functions do not call it.
jest.mock('svelte/store', () => ({
  derived: jest.fn(),
  writable: jest.fn()
}))

const spaceA = 'space-a' as Ref<Space>
const spaceB = 'space-b' as Ref<Space>
const card = 'card' as Ref<Doc>

function store (name: string): DocScopeStore {
  return { name } as unknown as DocScopeStore
}

describe('scope values', () => {
  it('treats a scope without a space and an object as empty', () => {
    expect(isEmptyScope(undefined)).toBe(true)
    expect(isEmptyScope({})).toBe(true)
    expect(isEmptyScope({ objectClass: 'class' as DocScope['objectClass'] })).toBe(true)
    expect(isEmptyScope({ space: spaceA })).toBe(false)
    expect(isEmptyScope({ objectId: card })).toBe(false)
  })

  it('compares scopes by their own fields', () => {
    expect(isSameScope({ space: spaceA }, { space: spaceA })).toBe(true)
    expect(isSameScope({ space: spaceA }, { space: spaceB })).toBe(false)
    expect(isSameScope(undefined, {})).toBe(true)
  })

  it('keeps the enclosing scope as a fallback', () => {
    expect(withOuter({ space: spaceA }, { objectId: card })).toEqual({ space: spaceA, outer: { objectId: card } })
    expect(withOuter({ space: spaceA }, undefined)).toEqual({ space: spaceA })
    expect(withOuter(undefined, { objectId: card })).toEqual({ objectId: card })
  })
})

describe('resolvePopupScope', () => {
  const opener: DocScope = { objectId: card }
  const selector: DocScope = { space: spaceA }

  it('uses the scope of the opener without providers', () => {
    expect(resolvePopupScope([], opener)).toBe(opener)
    expect(resolvePopupScope([], undefined)).toBeUndefined()
  })

  it('skips providers that declare nothing', () => {
    // e.g. an attribute editor of an empty draft created before the space selector
    const providers = [
      { own: undefined, scope: opener },
      { own: selector, scope: withOuter(selector, opener) }
    ]
    expect(resolvePopupScope(providers, opener)).toEqual({ space: spaceA, outer: opener })
  })

  it('prefers the provider created first', () => {
    const dialog: DocScope = { space: spaceB }
    const providers = [
      { own: dialog, scope: dialog },
      { own: selector, scope: selector }
    ]
    expect(resolvePopupScope(providers, opener)).toBe(dialog)
  })

  it('falls back to the opener when every provider is empty', () => {
    expect(resolvePopupScope([{ own: undefined, scope: opener }], opener)).toBe(opener)
  })
})

describe('marked elements', () => {
  function tree (): { root: HTMLElement, child: HTMLElement } {
    const root = document.createElement('div')
    const child = document.createElement('span')
    root.appendChild(child)
    return { root, child }
  }

  it('finds the scope of the closest marked ancestor', () => {
    const { root, child } = tree()
    const scope = store('root')
    expect(findDocScope(child)).toBeUndefined()
    markElement(root, scope)
    expect(findDocScope(child)).toBe(scope)
    expect(findDocScope(root)).toBe(scope)
  })

  it('uses the last mark and restores the previous one in any order of removal', () => {
    const { root, child } = tree()
    const first = store('first')
    const second = store('second')

    let a = markElement(root, first)
    let b = markElement(root, second)
    expect(findDocScope(child)).toBe(second)
    a.destroy()
    expect(findDocScope(child)).toBe(second)
    b.destroy()
    expect(findDocScope(child)).toBeUndefined()
    expect(root.hasAttribute('data-doc-scope')).toBe(false)

    a = markElement(root, first)
    b = markElement(root, second)
    b.destroy()
    expect(findDocScope(child)).toBe(first)
    a.destroy()
    expect(findDocScope(child)).toBeUndefined()
  })

  it('keeps the mark of a popup root above marks added later', () => {
    const { root, child } = tree()
    const popup = store('popup')
    const marker = store('marker')

    markElement(root, popup, true)
    const late = markElement(root, marker)
    expect(findDocScope(child)).toBe(popup)
    late.destroy()
    expect(findDocScope(child)).toBe(popup)
  })

  it('ignores a missing element', () => {
    expect(findDocScope(null)).toBeUndefined()
    expect(markElement(null, store('none')).destroy).not.toThrow()
  })
})
