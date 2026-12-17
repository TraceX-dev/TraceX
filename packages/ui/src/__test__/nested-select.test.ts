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

import type { IntlString } from '@hcengineering/platform'
import { deselectItems, selectItems } from '../nested-select'
import type { NestedSelectItem } from '../types'

function item (id: string, children: NestedSelectItem[] = []): NestedSelectItem {
  return { id, label: id as IntlString, children }
}

describe('nested-select', () => {
  const items = [item('file', [item('image', [item('png')])]), item('document')]

  it('selects only the given items and keeps the current selection', () => {
    expect(selectItems(['other', 'file'], items)).toEqual(['other', 'file', 'document'])
  })

  it('deselects items with all descendants and keeps unrelated values', () => {
    expect(deselectItems(['other', 'file', 'png', 'document'], items)).toEqual(['other'])
  })

  it('does not mutate the current selection', () => {
    const selected = ['file']
    selectItems(selected, items)
    deselectItems(selected, items)
    expect(selected).toEqual(['file'])
  })
})
