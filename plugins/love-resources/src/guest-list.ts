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

import { concatLink, type Ref, type Timestamp } from '@hcengineering/core'
import { parseGuestIdentity, type MeetingGuest, type MeetingGuestInvite } from '@hcengineering/love'

/** A guest without an account who is in the room now. */
export interface RoomGuest {
  _id: Ref<MeetingGuest>
  name: string
}

export type GuestInviteState = 'active' | 'revoked' | 'expired'

/** Guests among the participants of a room: only the love service gives out such identities and names. */
export function getRoomGuests (participants: Iterable<{ identity: string, name?: string }>): RoomGuest[] {
  const result: RoomGuest[] = []
  for (const participant of participants) {
    const _id = parseGuestIdentity(participant.identity)
    if (_id !== undefined) result.push({ _id, name: participant.name ?? '' })
  }
  return result
}

/** Requests in the order they were made. */
export function sortRequests (guests: MeetingGuest[]): MeetingGuest[] {
  return [...guests].sort((a, b) => a.requestedOn - b.requestedOn)
}

/** Whether there is a request the member has not been told about; `known` is updated to the current requests. */
export function hasNewRequest (known: Set<Ref<MeetingGuest>>, waiting: MeetingGuest[]): boolean {
  const isNew = waiting.some((it) => !known.has(it._id))
  known.clear()
  for (const guest of waiting) known.add(guest._id)
  return isNew
}

export function formatWaitingTime (requestedOn: Timestamp, now: Timestamp): string {
  const seconds = Math.max(0, Math.floor((now - requestedOn) / 1000))
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`
}

export function getGuestInviteState (
  invite: Pick<MeetingGuestInvite, 'revokedOn' | 'expiresOn'>,
  now: Timestamp
): GuestInviteState {
  if (invite.revokedOn !== undefined) return 'revoked'
  return invite.expiresOn <= now ? 'expired' : 'active'
}

/** How many guests have entered the meeting by an invite. */
export function countInviteVisits (
  guests: Array<Pick<MeetingGuest, 'invite' | 'joinedOn'>>,
  invite: Ref<MeetingGuestInvite>
): number {
  return guests.filter((it) => it.invite === invite && it.joinedOn !== undefined).length
}

/** The token goes to the fragment of the link, which browsers do not send to servers. */
export function buildGuestInviteLink (front: string, token: string): string {
  return concatLink(front, `/meetings#i=${token}`)
}

/** Local time of the start of a meeting, with the date when it is not today. */
export function formatStartTime (start: Timestamp, now: Timestamp, language: string): string {
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  const isToday = new Date(start).toDateString() === new Date(now).toDateString()
  const options: Intl.DateTimeFormatOptions = isToday ? time : { day: 'numeric', month: 'long', ...time }
  return new Intl.DateTimeFormat(language, options).format(start)
}

/** Minutes until a meeting that starts within an hour, undefined otherwise. */
export function getMinutesLeft (start: Timestamp | undefined, now: Timestamp): number | undefined {
  if (start === undefined) return undefined
  const minutes = Math.ceil((start - now) / (60 * 1000))
  return minutes > 0 && minutes <= 60 ? minutes : undefined
}

/** The name of a guest in the form that avatars take initials from: a guest writes it in one line. */
export function getGuestAvatarName (name: string): string {
  const [first = '', ...rest] = name.replace(/,/g, ' ').trim().split(/\s+/)
  const last = rest.pop()
  return last === undefined ? first : `${last},${first}`
}
