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

import { type Person } from '@hcengineering/contact'
import { type DocumentQuery, type Ref } from '@hcengineering/core'
import love, {
  isOffice,
  MeetingStatus,
  RoomAccess,
  RoomType,
  type MeetingEventLink,
  type MeetingMinutes,
  type ParticipantInfo,
  type Room
} from '@hcengineering/love'

import { type MeetingsMode } from './types'

/** Join is offered this long before a scheduled meeting starts. */
export const JOIN_BEFORE_START_MS = 15 * 60 * 1000

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** Upcoming lists the nearest meetings of this many days, starting from today. */
export const UPCOMING_DAYS = 7

/** The time range of the Upcoming list: from the start of today. */
export function getUpcomingRange (now: number): { from: number, to: number } {
  const from = startOfDay(now)
  return { from, to: from + UPCOMING_DAYS * DAY_MS }
}

/** A scheduled meeting is still offered on its room card this long after its start time. */
export const SCHEDULED_GRACE_MS = 60 * MINUTE_MS

export interface LiveMeeting {
  meeting: MeetingMinutes
  room: Room | undefined
  participants: ParticipantInfo[]
  startedAt: number
  mine: boolean
}

export type LiveMeetingAction = 'return' | 'join' | 'knock' | 'dnd'

export type PersonState = 'available' | 'busy' | 'dnd' | 'offline'

/**
 * A meeting is listed for a person who is not in it only when it is neither private nor a direct call.
 * Meetings started before these flags existed have none: in a personal office they are treated as direct calls.
 */
export function isMeetingVisible (
  meeting: MeetingMinutes,
  room: Room | undefined,
  myMeeting: Ref<MeetingMinutes> | undefined
): boolean {
  if (meeting._id === myMeeting) return true
  if (meeting.private === true || meeting.direct === true) return false
  if (meeting.direct === undefined && room !== undefined && isOffice(room)) return false
  return true
}

export function getLiveMeetings (
  meetings: MeetingMinutes[],
  rooms: Room[],
  infos: ParticipantInfo[],
  myMeeting: Ref<MeetingMinutes> | undefined
): LiveMeeting[] {
  const roomById = new Map<Ref<Room>, Room>(rooms.map((it) => [it._id, it]))
  const result: LiveMeeting[] = []
  for (const meeting of meetings) {
    if (meeting.status !== MeetingStatus.Active) continue
    const participants = infos.filter((it) => it.meeting === meeting._id)
    // Agents are shown, but a meeting with nobody but agents is not live.
    // The love service creates participants without a kind, so only an explicit agent is left out.
    if (!participants.some((it) => it.kind !== 'agent')) continue
    const room = roomById.get(meeting.attachedTo as Ref<Room>)
    if (!isMeetingVisible(meeting, room, myMeeting)) continue
    result.push({
      meeting,
      room,
      participants,
      // A scheduled meeting is created long before it starts
      startedAt: meeting.meetingScheduledDate ?? meeting.createdOn ?? meeting.modifiedOn,
      mine: meeting._id === myMeeting
    })
  }
  // My meeting first, then the ones that started most recently
  return result.sort((a, b) => Number(b.mine) - Number(a.mine) || b.startedAt - a.startedAt)
}

export function getLiveMeetingAction (live: LiveMeeting, me: Ref<Person>): LiveMeetingAction {
  if (live.mine) return 'return'
  if (live.meeting.access === RoomAccess.DND || live.room?.access === RoomAccess.DND) return 'dnd'
  const room = live.room
  // Knocking works for personal offices only: the request goes to the owner of the office
  if (room !== undefined && isOffice(room) && room.person !== me && live.meeting.access === RoomAccess.Knock) {
    return 'knock'
  }
  return 'join'
}

/** The shared room of a live meeting, unless the title of the meeting already names it. */
export function getLiveRoomName (live: LiveMeeting): string | undefined {
  const { room, meeting } = live
  if (room === undefined || isOffice(room) || room.name === '') return undefined
  return meeting.title.toLowerCase().includes(room.name.toLowerCase()) ? undefined : room.name
}

/** Rooms listed on the Office home: shared rooms without personal offices and the reception. */
export function getSharedRooms (rooms: Room[]): Room[] {
  return rooms
    .filter((it) => !isOffice(it) && it._id !== love.ids.Reception && it.type !== RoomType.Reception)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The query of the Meetings page.
 * My meetings are found by participation, whatever the room is, so private meetings and direct calls are included.
 * Shared rooms list the meetings open to everyone; a private meeting stays in My meetings of its participants.
 */
export function getMeetingsQuery (
  mode: MeetingsMode,
  mine: Array<Ref<MeetingMinutes>>,
  sharedRooms: Room[]
): DocumentQuery<MeetingMinutes> {
  if (mode === 'my') return { _id: { $in: mine } }
  return {
    attachedTo: { $in: sharedRooms.map((it) => it._id) },
    private: { $ne: true },
    direct: { $ne: true }
  }
}

const GENERATED_TITLE_DATE = /\s+\d{1,2} [A-Z][a-z]+ \d{4}$/

/**
 * A meeting started without a title is named "<room> <day month year>".
 * Lists that show the time separately drop the date.
 */
export function getShortMeetingTitle (title: string): string {
  const short = title.replace(GENERATED_TITLE_DATE, '')
  return short !== '' ? short : title
}

export function getDurationMinutes (startedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - startedAt) / MINUTE_MS))
}

export function getPersonState (online: boolean, inMeeting: boolean, dnd: boolean): PersonState {
  if (inMeeting) return 'busy'
  if (!online) return 'offline'
  if (dnd) return 'dnd'
  return 'available'
}

const PERSON_STATE_ORDER: Record<PersonState, number> = {
  available: 0,
  busy: 1,
  dnd: 2,
  offline: 3
}

export function comparePersonStates (a: PersonState, b: PersonState): number {
  return PERSON_STATE_ORDER[a] - PERSON_STATE_ORDER[b]
}

export function matchesSearch (query: string, name: string): boolean {
  const normalized = query.trim().toLowerCase()
  return normalized === '' || name.toLowerCase().includes(normalized)
}

export type RoomAction = 'leave' | 'join' | 'start' | 'none'

/** The single action of a room card. Shared rooms let people in directly, knocking works for offices only. */
export function getRoomAction (locked: boolean, people: number, mine: boolean): RoomAction {
  if (mine) return 'leave'
  if (locked) return 'none'
  return people > 0 ? 'join' : 'start'
}

export function startOfDay (time: number): number {
  const date = new Date(time)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** The next meeting scheduled in a room for today, shown on an empty room card. */
export function getNextScheduled (meetings: MeetingMinutes[], room: Ref<Room>, now: number): MeetingMinutes | undefined {
  const dayEnd = startOfDay(now) + DAY_MS
  let result: MeetingMinutes | undefined
  for (const meeting of meetings) {
    const date = meeting.meetingScheduledDate
    if (meeting.attachedTo !== room || meeting.status !== MeetingStatus.Scheduled || date === undefined) continue
    if (date < now - SCHEDULED_GRACE_MS || date >= dayEnd) continue
    if (result === undefined || date < (result.meetingScheduledDate ?? 0)) result = meeting
  }
  return result
}

export type UpcomingKind = 'overdue' | 'soon' | 'later'

export interface UpcomingItem {
  event: MeetingEventLink
  meeting: MeetingMinutes | undefined
  kind: UpcomingKind
  minutes: number
}

/**
 * Upcoming meetings of the current user, all of them without a limit. Every participant has a copy of the event, the copies share the event id.
 * A meeting that is already going on is listed in Live now instead. A meeting whose time has come but nobody
 * started it stays here until its end time; meetings about to start go first.
 */
export function getUpcomingItems (
  events: MeetingEventLink[],
  meetings: Map<Ref<MeetingMinutes>, MeetingMinutes>,
  now: number,
  limit: number = Infinity
): UpcomingItem[] {
  const seen = new Set<string>()
  const result: UpcomingItem[] = []
  for (const event of events) {
    if (seen.has(event.eventId) || event.dueDate <= now) continue
    seen.add(event.eventId)
    const meeting = meetings.get(event.meetingId)
    if (
      meeting !== undefined &&
      (meeting.status === MeetingStatus.Active || meeting.status === MeetingStatus.Pending)
    ) {
      continue
    }
    if (event.date <= now) {
      // Nobody has started it; a finished meeting is not in the store of unfinished ones
      if (meeting?.status !== MeetingStatus.Scheduled) continue
      result.push({ event, meeting, kind: 'overdue', minutes: Math.floor((now - event.date) / MINUTE_MS) })
    } else if (event.date - now <= JOIN_BEFORE_START_MS) {
      result.push({ event, meeting, kind: 'soon', minutes: Math.ceil((event.date - now) / MINUTE_MS) })
    } else {
      result.push({ event, meeting, kind: 'later', minutes: 0 })
    }
  }
  const rank = (item: UpcomingItem): number => (item.kind === 'later' ? 1 : 0)
  return result.sort((a, b) => rank(a) - rank(b) || a.event.date - b.event.date).slice(0, limit)
}

/** A meeting title made of participant names shows this many names, the rest as "+N". */
export const TITLE_NAMES_LIMIT = 2

/**
 * The default title of a meeting started without a purpose: the first names of its participants,
 * for example "Artyom, Charles" or "Artyom, Charles +2". Empty when there are no names.
 */
export function formatNamesTitle (names: string[]): string {
  const filled = names.map((it) => it.trim()).filter((it) => it !== '')
  const shown = filled.slice(0, TITLE_NAMES_LIMIT).join(', ')
  const rest = filled.length - TITLE_NAMES_LIMIT
  return rest > 0 ? `${shown} +${rest}` : shown
}
