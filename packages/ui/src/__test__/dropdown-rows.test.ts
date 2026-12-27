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
import { getDropdownRows } from '../dropdown-rows'
import type { DropdownTextItem, DropdownTextItemGroup } from '../types'

const cards: DropdownTextItemGroup = { id: 'cards', label: 'cards' as IntlString }
const chat: DropdownTextItemGroup = { id: 'chat', label: 'chat' as IntlString }

function item (id: string, group?: DropdownTextItemGroup): DropdownTextItem {
  return { id, label: id, group }
}

describe('dropdown-rows', () => {
  const items = [item('a', cards), item('b', cards), item('c', chat), item('d', chat)]

  function layout (pinned: string[]): string[] {
    return getDropdownRows(items, new Set(pinned)).map(
      (row) => `${row.startsSection ? '#' : ''}${row.pinned ? '*' : ''}${row.item.id}`
    )
  }

  it('starts a section for every group', () => {
    expect(layout([])).toEqual(['#a', 'b', '#c', 'd'])
  })

  it('puts pinned items of all groups into one section above the rest', () => {
    expect(layout(['d', 'b'])).toEqual(['#*b', '*d', '#a', '#c'])
  })

  it('ignores pinned ids missing in items', () => {
    expect(layout(['x'])).toEqual(['#a', 'b', '#c', 'd'])
  })

  it('has one section for items without groups', () => {
    const rows = getDropdownRows([item('x'), item('y')], new Set())
    expect(rows.map((row) => row.startsSection)).toEqual([true, false])
  })
})
