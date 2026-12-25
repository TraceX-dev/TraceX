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

import { type Ref } from '@hcengineering/core'
import { getGuestIdentity, type MeetingGuest, type MeetingGuestInvite } from '@hcengineering/love'

import {
  buildGuestInviteLink,
  getGuestAvatarName,
  countInviteVisits,
  formatWaitingTime,
  getGuestInviteState,
  getRoomGuests,
  hasNewRequest,
  sortRequests
} from '../guest-list'

const id = (value: string): Ref<MeetingGuest> => value as Ref<MeetingGuest>

function request (_id: string, requestedOn = 0): MeetingGuest {
  const guest: Partial<MeetingGuest> = { _id: id(_id), requestedOn, status: 'waiting' }
  return guest as MeetingGuest
}

describe('getRoomGuests', () => {
  it('takes only participants with the identity of a guest', () => {
    expect(
      getRoomGuests([
        { identity: 'person-1', name: 'Doe,John' },
        { identity: getGuestIdentity(id('g1')), name: 'Anna Weber' },
        { identity: 'guest:', name: 'Nobody' },
        { identity: getGuestIdentity(id('g2')) }
      ])
    ).toEqual([
      { _id: 'g1', name: 'Anna Weber' },
      { _id: 'g2', name: '' }
    ])
  })
})

describe('requests', () => {
  it('are shown in the order they were made', () => {
    expect(sortRequests([request('b', 2), request('a', 1)]).map((it) => it._id)).toEqual(['a', 'b'])
  })

  it('are announced once each, also after the others are decided on', () => {
    const known = new Set<Ref<MeetingGuest>>()
    expect(hasNewRequest(known, [request('a')])).toBe(true)
    expect(hasNewRequest(known, [request('a')])).toBe(false)
    expect(hasNewRequest(known, [request('a'), request('b')])).toBe(true)
    expect(hasNewRequest(known, [request('b')])).toBe(false)
    expect(hasNewRequest(known, [])).toBe(false)
  })
})

describe('formatWaitingTime', () => {
  it.each([
    [0, '0:00'],
    [42_900, '0:42'],
    [605_000, '10:05'],
    [-5_000, '0:00']
  ])('shows %d ms as %s', (elapsed, expected) => {
    expect(formatWaitingTime(1_000_000, 1_000_000 + elapsed)).toBe(expected)
  })
})

describe('guest invites', () => {
  it('are active until they expire or are revoked', () => {
    expect(getGuestInviteState({ expiresOn: 10 }, 9)).toBe('active')
    expect(getGuestInviteState({ expiresOn: 10 }, 10)).toBe('expired')
    expect(getGuestInviteState({ expiresOn: 10, revokedOn: 5 }, 20)).toBe('revoked')
  })

  it('count only guests who entered the meeting', () => {
    const invite = 'i1' as Ref<MeetingGuestInvite>
    const other = 'i2' as Ref<MeetingGuestInvite>
    expect(countInviteVisits([{ invite, joinedOn: 1 }, { invite }, { invite: other, joinedOn: 1 }], invite)).toBe(1)
  })

  it('keep the token in the fragment of the link', () => {
    const link = new URL(buildGuestInviteLink('https://front.test/', 'ws.id.secret'))
    expect(link.pathname + link.search).toBe('/meetings')
    expect(link.hash).toBe('#i=ws.id.secret')
  })
})

describe('getGuestAvatarName', () => {
  it.each([
    ['Test Guest', 'Guest,Test'],
    ['  Anna Maria  Weber ', 'Weber,Anna'],
    ['Weber, Anna', 'Anna,Weber'],
    ['Anna', 'Anna'],
    ['', '']
  ])('gives both initials of "%s"', (name, expected) => {
    expect(getGuestAvatarName(name)).toBe(expected)
  })
})
