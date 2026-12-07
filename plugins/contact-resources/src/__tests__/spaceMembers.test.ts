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

import type { AccountUuid, Ref, Space, UserGroup } from '@hcengineering/core'
import { getSpaceMembersData, getSpaceMembersUpdate } from '../spaceMembers'

const A = 'acc-a' as AccountUuid
const B = 'acc-b' as AccountUuid
const G = 'acc-g' as AccountUuid

function space (members: AccountUuid[], directMembers?: AccountUuid[]): Space {
  return { members, directMembers } as unknown as Space
}

describe('getSpaceMembersUpdate', () => {
  it('makes a member through a group a direct one', () => {
    // G is already a member through a group: members do not change, directMembers do.
    expect(getSpaceMembersUpdate(space([A, G], [A]), [A, G], [A, G])).toEqual({ directMembers: [A, G] })
  })

  it('writes only directMembers when the form edits them', () => {
    expect(getSpaceMembersUpdate(space([A, G], [A]), [A, B, G], [A, B])).toEqual({ directMembers: [A, B] })
  })

  it('is empty when direct members did not change', () => {
    expect(getSpaceMembersUpdate(space([A, G], [A]), [A, G], [A])).toEqual({})
  })

  it('compares with members of a space without directMembers', () => {
    expect(getSpaceMembersUpdate(space([A, B]), [A, B], [B, A])).toEqual({})
  })

  it('writes groups that changed with the members', () => {
    const stored = { members: [A, G], directMembers: [A], groups: ['g1'] } as unknown as Space
    expect(getSpaceMembersUpdate(stored, [A], [A], [])).toEqual({ groups: [] })
    expect(getSpaceMembersUpdate(stored, [A, B, G], [A, B], ['g1'] as any)).toEqual({ directMembers: [A, B] })
    expect(getSpaceMembersUpdate(stored, [A, G], [A], undefined)).toEqual({})
  })

  it('writes members when the form does not edit direct members', () => {
    expect(getSpaceMembersUpdate(space([A]), [A, B], undefined)).toEqual({ members: [A, B] })
    expect(getSpaceMembersUpdate(space([A, B]), [B, A], undefined)).toEqual({})
  })
})

describe('getSpaceMembersData', () => {
  const group = 'g1' as Ref<UserGroup>

  it('keeps members given by the selected groups out of direct members', () => {
    expect(getSpaceMembersData([A, G], [A], [group])).toEqual({ members: [A, G], directMembers: [A], groups: [group] })
  })

  it('does not write groups when none is selected', () => {
    expect(getSpaceMembersData([A], [A], [])).toEqual({ members: [A], directMembers: [A] })
  })

  it('writes only members when the form does not edit direct members', () => {
    expect(getSpaceMembersData([A, B], undefined)).toEqual({ members: [A, B] })
  })
})
