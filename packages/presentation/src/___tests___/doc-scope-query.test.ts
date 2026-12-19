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

import type { AccountUuid, Doc, DocumentQuery } from '@hcengineering/core'
import { isPeopleListQuery, restrictPeopleQuery } from '../doc-scope-query'

const a = 'account-a' as AccountUuid
const b = 'account-b' as AccountUuid
const c = 'account-c' as AccountUuid

function q (query: Record<string, unknown>): DocumentQuery<Doc> {
  return query
}

describe('isPeopleListQuery', () => {
  it('treats queries without identity conditions as lists', () => {
    expect(isPeopleListQuery(q({}))).toBe(true)
    expect(isPeopleListQuery(q({ active: true, name: { $like: '%bob%' } }))).toBe(true)
  })

  it('treats exclusions as lists', () => {
    expect(isPeopleListQuery(q({ _id: { $nin: ['p1'] } }))).toBe(true)
    expect(isPeopleListQuery(q({ _id: { $ne: 'p1' } }))).toBe(true)
  })

  it('does not narrow queries for known people', () => {
    expect(isPeopleListQuery(q({ _id: 'p1' }))).toBe(false)
    expect(isPeopleListQuery(q({ personUuid: a }))).toBe(false)
    expect(isPeopleListQuery(q({ _id: { $in: ['p1', 'p2'] } }))).toBe(false)
    expect(isPeopleListQuery(q({ _id: { $in: ['p1'], $nin: ['p2'] } }))).toBe(false)
  })
})

describe('restrictPeopleQuery', () => {
  it('adds the accounts and keeps other conditions', () => {
    expect(restrictPeopleQuery(q({ active: true }), [a, b])).toEqual({ active: true, personUuid: { $in: [a, b] } })
  })

  it('intersects with the accounts the query already asks for', () => {
    expect(restrictPeopleQuery(q({ personUuid: { $in: [b, c] } }), [a, b])).toEqual({ personUuid: { $in: [b] } })
  })

  it('never widens a query', () => {
    expect(restrictPeopleQuery(q({ personUuid: { $in: [c] } }), [a, b])).toEqual({ personUuid: { $in: [] } })
  })

  it('keeps other operators of the field', () => {
    expect(restrictPeopleQuery(q({ personUuid: { $ne: a } }), [a, b])).toEqual({
      personUuid: { $ne: a, $in: [a, b] }
    })
  })

  it('does not change the given query', () => {
    const query = q({ active: true })
    restrictPeopleQuery(query, [a])
    expect(query).toEqual({ active: true })
  })
})
