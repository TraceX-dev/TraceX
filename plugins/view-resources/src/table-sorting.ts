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

import { type Doc, getObjectValue, type SortingOrder } from '@hcengineering/core'

export function getTableSortKeys (key: string | string[]): string[] {
  return (Array.isArray(key) ? key : [key]).filter((key) => key !== '')
}

type SortValue = string | number | boolean

function compareValues (a: SortValue, b: SortValue): number {
  if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b))
  return Number(a) - Number(b)
}

function getSortValue (value: unknown, order: SortingOrder): SortValue | undefined {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (!Array.isArray(value)) return undefined

  let first: SortValue | undefined
  for (const item of value) {
    const candidate = getSortValue(item, order)
    if (candidate !== undefined && (first === undefined || compareValues(candidate, first) * order < 0)) {
      first = candidate
    }
  }
  return first
}

export function sortAssociationRows (objects: Doc[], keys: string[], order: SortingOrder): Doc[] {
  const rows = objects.map((object) => ({
    object,
    values: keys.map((key) => getSortValue(getObjectValue(key, object), order))
  }))
  rows.sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const left = a.values[i]
      const right = b.values[i]
      if (left === undefined && right === undefined) continue
      if (left === undefined) return 1
      if (right === undefined) return -1
      const comparison = compareValues(left, right)
      if (comparison !== 0) return comparison * order
    }
    return 0
  })
  return rows.map((row) => row.object)
}
