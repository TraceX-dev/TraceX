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

import type { NestedSelectItem } from './types'

type ItemId = NestedSelectItem['id']

function collectIds (items: NestedSelectItem[], ids = new Set<ItemId>()): Set<ItemId> {
  for (const item of items) {
    ids.add(item.id)
    collectIds(item.children ?? [], ids)
  }
  return ids
}

/**
 * Adds the given items to the selection. Children are not added, since a parent item stands for its whole branch.
 */
export function selectItems (selected: ItemId[], items: NestedSelectItem[]): ItemId[] {
  return Array.from(new Set([...selected, ...items.map((item) => item.id)]))
}

/**
 * Removes the given items and all their descendants from the selection.
 */
export function deselectItems (selected: ItemId[], items: NestedSelectItem[]): ItemId[] {
  const ids = collectIds(items)
  return selected.filter((id) => !ids.has(id))
}
