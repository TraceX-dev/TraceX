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

export interface SelectAllAction<T> {
  /** Whether all items are already selected, so the action deselects them. */
  allSelected: boolean
  /** Number of items the action is applied to. */
  count: number
  /** Selection after the action. */
  result: T[]
}

/**
 * Calculates the "Select all" / "Deselect all" action for the given items. Selected values outside of items are kept.
 * @param skipSelect - items which can only be selected one by one
 * @param skipDeselect - items which can not be deselected
 * @returns undefined when there is nothing to change
 */
export function getSelectAllAction<T> (
  selected: Iterable<T>,
  items: T[],
  skipSelect: T[] = [],
  skipDeselect: T[] = []
): SelectAllAction<T> | undefined {
  const current = new Set(selected)

  const skippedSelect = new Set(skipSelect)
  const toSelect = items.filter((item) => !skippedSelect.has(item))
  if (toSelect.some((item) => !current.has(item))) {
    return { allSelected: false, count: toSelect.length, result: Array.from(new Set([...current, ...toSelect])) }
  }

  const skippedDeselect = new Set(skipDeselect)
  const toDeselect = new Set(items.filter((item) => current.has(item) && !skippedDeselect.has(item)))
  if (toDeselect.size === 0) return undefined

  return {
    allSelected: true,
    count: toDeselect.size,
    result: Array.from(current).filter((item) => !toDeselect.has(item))
  }
}
