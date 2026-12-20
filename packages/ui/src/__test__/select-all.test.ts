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

import { getSelectAllAction } from '../select-all'

describe('getSelectAllAction', () => {
  it('selects all items and keeps values outside of them', () => {
    expect(getSelectAllAction(['x', 'a'], ['a', 'b'])).toEqual({
      allSelected: false,
      count: 2,
      result: ['x', 'a', 'b']
    })
  })

  it('deselects only the given items when all of them are selected', () => {
    expect(getSelectAllAction(new Set(['x', 'a', 'b']), ['a', 'b'])).toEqual({
      allSelected: true,
      count: 2,
      result: ['x']
    })
  })

  it('does not select skipped items, but deselects them', () => {
    expect(getSelectAllAction([], ['a', 'anonymous'], ['anonymous'])?.result).toEqual(['a'])
    expect(getSelectAllAction(['a'], ['a', 'anonymous'], ['anonymous'])?.allSelected).toBe(true)
    expect(getSelectAllAction(['a', 'anonymous'], ['a', 'anonymous'], ['anonymous'])?.result).toEqual([])
  })

  it('keeps items which can not be deselected', () => {
    expect(getSelectAllAction(['a', 'b'], ['a', 'b'], [], ['a'])).toEqual({
      allSelected: true,
      count: 1,
      result: ['a']
    })
  })

  it('returns undefined when there is nothing to change', () => {
    expect(getSelectAllAction(['x'], [])).toBeUndefined()
    expect(getSelectAllAction(['a'], ['a'], [], ['a'])).toBeUndefined()
    expect(getSelectAllAction([], ['anonymous'], ['anonymous'])).toBeUndefined()
  })
})
