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

import type { DropdownTextItem } from './types'

export interface DropdownRow {
  item: DropdownTextItem
  /** The row belongs to the section shown above the groups. */
  pinned: boolean
  /** The row is the first one of its section. */
  startsSection: boolean
}

/**
 * Splits dropdown items into sections: pinned items first, then the rest by group.
 * The order of items is kept, so items of one group have to be adjacent.
 */
export function getDropdownRows (
  items: DropdownTextItem[],
  pinnedIds: ReadonlySet<DropdownTextItem['id']>
): DropdownRow[] {
  const ordered = [
    ...items.filter((item) => pinnedIds.has(item.id)),
    ...items.filter((item) => !pinnedIds.has(item.id))
  ]
  return ordered.map((item, index) => {
    const pinned = pinnedIds.has(item.id)
    const previous = ordered[index - 1]
    const startsSection =
      previous === undefined ||
      pinnedIds.has(previous.id) !== pinned ||
      (!pinned && previous.group?.id !== item.group?.id)
    return { item, pinned, startsSection }
  })
}
