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

import core, { type Class, type Doc, type Hierarchy, type Ref } from '@hcengineering/core'
import type { IndexedDoc, SearchPresenter } from '@hcengineering/server-core'
import { mapSearchResultDoc } from '../mapper'

describe('mapSearchResultDoc title components', () => {
  const _class = 'test:class:Card' as Ref<Class<Doc>>
  const presenter = {
    title: { component: 'test:component:Title', fields: [['_id'], ['title']], template: [['title']] },
    shortTitle: { component: 'test:component:ShortTitle', fields: [['code']], template: [['code']] }
  } as unknown as SearchPresenter

  const hierarchy = {
    hasClass: () => true,
    classHierarchyMixin: (_: Ref<Class<Doc>>, mixin: Ref<Class<Doc>>) =>
      mixin === core.mixin.VersionableClass ? undefined : presenter
  } as unknown as Hierarchy

  function raw (extra: Partial<IndexedDoc> = {}): IndexedDoc {
    return {
      id: 'card-1',
      _class: [_class],
      space: core.space.Workspace,
      modifiedBy: core.account.System,
      modifiedOn: 0,
      searchTitle: 'Indexed title',
      searchShortTitle: 'C-1',
      ...extra
    } as unknown as IndexedDoc
  }

  it('falls back to the plain title for entries indexed without component fields', () => {
    const doc = mapSearchResultDoc(hierarchy, raw())
    expect(doc.title).toBe('Indexed title')
    expect(doc.shortTitle).toBe('C-1')
    expect(doc.titleComponent).toBeUndefined()
    expect(doc.shortTitleComponent).toBeUndefined()
  })

  it('maps component props from indexed fields', () => {
    const doc = mapSearchResultDoc(
      hierarchy,
      raw({ searchTitle_fields: ['card-1', 'Indexed title'], searchShortTitle_fields: ['C-1'] })
    )
    expect(doc.titleComponent).toEqual({
      component: 'test:component:Title',
      props: { _id: 'card-1', title: 'Indexed title' }
    })
    expect(doc.shortTitleComponent).toEqual({ component: 'test:component:ShortTitle', props: { code: 'C-1' } })
  })
})
