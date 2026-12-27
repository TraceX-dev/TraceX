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
import { generateId, type Ref } from '@hcengineering/core'
import {
  MeetingStatus,
  RoomAccess,
  RoomType,
  type MeetingEventLink,
  type MeetingMinutes,
  type Office,
  type ParticipantInfo,
  type Room
} from '@hcengineering/love'

import {
  comparePersonStates,
  formatNamesTitle,
  getDurationMinutes,
  getLiveMeetingAction,
  getLiveMeetings,
  getLiveRoomName,
  getMeetingsQuery,
  getNextScheduled,
  getPersonState,
  getRoomAction,
  getShortMeetingTitle,
  getSharedRooms,
  getUpcomingItems,
  getUpcomingRange,
  isMeetingVisible,
  matchesSearch,
  type LiveMeeting
} from '../office'

const me = generateId<Person>()
const other = generateId<Person>()

function sharedRoom (access: RoomAccess = RoomAccess.Open): Room {
  const room: Partial<Room> = { _id: generateId<Room>(), name: 'Planning', type: RoomType.Video, access }
  return room as Room
}

function office (person: Ref<Person>, access: RoomAccess = RoomAccess.Knock): Office {
  const room: Partial<Office> = { _id: generateId<Office>(), name: '', type: RoomType.Video, access, person }
  return room as Office
}

function meeting (room: Room, data: Partial<MeetingMinutes> = {}): MeetingMinutes {
  const mm: Partial<MeetingMinutes> = {
    _id: generateId<MeetingMinutes>(),
    attachedTo: room._id,
    title: 'Sprint planning',
    status: MeetingStatus.Active,
    access: room.access,
    createdOn: 1000,
    modifiedOn: 1000,
    ...data
  }
  return mm as MeetingMinutes
}

// The love service creates participants without a kind, so the helper leaves it out unless asked
function participant (mm: MeetingMinutes, person: Ref<Person>, kind?: 'user' | 'agent'): ParticipantInfo {
  const info: Partial<ParticipantInfo> = {
    _id: generateId<ParticipantInfo>(),
    ...(kind !== undefined && { kind }),
    person,
    meeting: mm._id,
    room: mm.attachedTo as Ref<Room>
  }
  return info as ParticipantInfo
}

describe('isMeetingVisible', () => {
  it('shows a meeting in a shared room', () => {
    const room = sharedRoom()
    expect(isMeetingVisible(meeting(room), room, undefined)).toBe(true)
  })

  it('hides direct calls and private meetings from other people', () => {
    const room = office(other)
    expect(isMeetingVisible(meeting(room, { direct: true }), room, undefined)).toBe(false)
    expect(isMeetingVisible(meeting(room, { direct: false, private: true }), room, undefined)).toBe(false)
  })

  it('shows an ad-hoc meeting hosted in a personal office', () => {
    const room = office(other)
    expect(isMeetingVisible(meeting(room, { direct: false, private: false }), room, undefined)).toBe(true)
  })

  it('treats a meeting without flags in a personal office as a direct call', () => {
    const room = office(other)
    expect(isMeetingVisible(meeting(room), room, undefined)).toBe(false)
  })

  it('always shows my own meeting', () => {
    const room = office(other)
    const mm = meeting(room, { direct: true, private: true })
    expect(isMeetingVisible(mm, room, mm._id)).toBe(true)
  })
})

describe('getLiveMeetings', () => {
  it('lists active meetings with people, my meeting first', () => {
    const room1 = sharedRoom()
    const room2 = sharedRoom()
    const first = meeting(room1, { createdOn: 1000 })
    const mine = meeting(room2, { createdOn: 500 })
    const infos = [participant(first, other), participant(mine, me)]

    const live = getLiveMeetings([first, mine], [room1, room2], infos, mine._id)

    expect(live.map((it) => it.meeting._id)).toEqual([mine._id, first._id])
    expect(live[0].mine).toBe(true)
  })

  it('skips finished, empty and agent-only meetings', () => {
    const room = sharedRoom()
    const finished = meeting(room, { status: MeetingStatus.Finished })
    const empty = meeting(room)
    const agentOnly = meeting(room)
    const infos = [participant(finished, other), participant(agentOnly, other, 'agent')]

    expect(getLiveMeetings([finished, empty, agentOnly], [room], infos, undefined)).toHaveLength(0)
  })

  it('counts participants created without a kind as people', () => {
    const room = sharedRoom()
    const mm = meeting(room)

    expect(getLiveMeetings([mm], [room], [participant(mm, other)], undefined)).toHaveLength(1)
    expect(getLiveMeetings([mm], [room], [participant(mm, other, 'user')], undefined)).toHaveLength(1)
  })

  it('uses the scheduled date as the start of a scheduled meeting', () => {
    const room = sharedRoom()
    const mm = meeting(room, { createdOn: 1000, meetingScheduledDate: 5000 })

    const live = getLiveMeetings([mm], [room], [participant(mm, other)], undefined)

    expect(live[0].startedAt).toBe(5000)
  })
})

describe('getLiveMeetingAction', () => {
  function live (room: Room, data: Partial<MeetingMinutes> = {}, mine = false): ReturnType<typeof getLiveMeetings>[0] {
    const mm = meeting(room, { direct: false, ...data })
    return getLiveMeetings([mm], [room], [participant(mm, other)], mine ? mm._id : undefined)[0]
  }

  it('joins a meeting in a shared room', () => {
    expect(getLiveMeetingAction(live(sharedRoom()), me)).toBe('join')
  })

  it('knocks on a meeting in the office of another person', () => {
    expect(getLiveMeetingAction(live(office(other)), me)).toBe('knock')
  })

  it('joins a meeting in my own office without knocking', () => {
    expect(getLiveMeetingAction(live(office(me)), me)).toBe('join')
  })

  it('does not offer to enter a locked room', () => {
    expect(getLiveMeetingAction(live(sharedRoom(RoomAccess.DND)), me)).toBe('dnd')
  })

  it('returns to my current meeting', () => {
    expect(getLiveMeetingAction(live(sharedRoom(), {}, true), me)).toBe('return')
  })
})

describe('getLiveRoomName', () => {
  function live (room: Room, title: string): LiveMeeting {
    return { meeting: meeting(room, { title }), room, participants: [], startedAt: 0, mine: false }
  }

  it('names the shared room when the title does not', () => {
    expect(getLiveRoomName(live(sharedRoom(), 'Design review'))).toBe('Planning')
  })

  it('does not repeat a room named in the title', () => {
    expect(getLiveRoomName(live(sharedRoom(), 'planning 22 December 2026'))).toBeUndefined()
  })

  it('does not name personal offices', () => {
    expect(getLiveRoomName(live(office(other), 'Design review'))).toBeUndefined()
  })
})

describe('getMeetingsQuery', () => {
  it('finds my meetings in any room, private ones included', () => {
    const ids = [generateId<MeetingMinutes>(), generateId<MeetingMinutes>()]
    expect(getMeetingsQuery('my', ids, [sharedRoom()])).toEqual({ _id: { $in: ids } })
  })

  it('lists only open meetings of shared rooms', () => {
    const room = sharedRoom()
    expect(getMeetingsQuery('shared', [], [room])).toEqual({
      attachedTo: { $in: [room._id] },
      private: { $ne: true },
      direct: { $ne: true }
    })
  })
})

describe('helpers', () => {
  it('lists shared rooms only, sorted by name', () => {
    const a: Room = { ...sharedRoom(), name: 'B' }
    const b: Room = { ...sharedRoom(), name: 'A' }
    const reception: Room = { ...sharedRoom(), type: RoomType.Reception }

    expect(getSharedRooms([a, office(me), reception, b]).map((it) => it.name)).toEqual(['A', 'B'])
  })

  it('computes the duration in whole minutes', () => {
    expect(getDurationMinutes(0, 24 * 60 * 1000 + 59 * 1000)).toBe(24)
    expect(getDurationMinutes(1000, 0)).toBe(0)
  })

  it('orders people: available, busy, do not disturb, offline', () => {
    const states = [
      getPersonState(false, false, false),
      getPersonState(true, false, true),
      getPersonState(true, true, false),
      getPersonState(true, false, false)
    ]

    expect(states.sort(comparePersonStates)).toEqual(['available', 'busy', 'dnd', 'offline'])
  })

  it('matches names case-insensitively', () => {
    expect(matchesSearch('  BOR ', 'Boris Sokolov')).toBe(true)
    expect(matchesSearch('', 'Boris Sokolov')).toBe(true)
    expect(matchesSearch('lev', 'Boris Sokolov')).toBe(false)
  })
})

describe('getRoomAction', () => {
  it('starts an empty room and joins a busy one', () => {
    expect(getRoomAction(false, 0, false)).toBe('start')
    expect(getRoomAction(false, 2, false)).toBe('join')
  })

  it('offers to leave my own room, even when it is locked', () => {
    expect(getRoomAction(true, 1, true)).toBe('leave')
  })

  it('offers nothing in a locked room', () => {
    expect(getRoomAction(true, 2, false)).toBe('none')
  })
})

const MINUTE = 60 * 1000
// 12:00 local time, so that "today" in the tests is not crossed by the time shifts below
const NOON = new Date(2026, 11, 7, 12, 0, 0).getTime()

describe('getNextScheduled', () => {
  it('picks the earliest meeting scheduled in the room for today', () => {
    const room = sharedRoom()
    const later = meeting(room, { status: MeetingStatus.Scheduled, meetingScheduledDate: NOON + 120 * MINUTE })
    const sooner = meeting(room, { status: MeetingStatus.Scheduled, meetingScheduledDate: NOON + 30 * MINUTE })
    const elsewhere = meeting(sharedRoom(), { status: MeetingStatus.Scheduled, meetingScheduledDate: NOON })

    expect(getNextScheduled([later, sooner, elsewhere], room._id, NOON)?._id).toBe(sooner._id)
  })

  it('skips meetings of other days and long past ones', () => {
    const room = sharedRoom()
    const tomorrow = meeting(room, { status: MeetingStatus.Scheduled, meetingScheduledDate: NOON + 24 * 60 * MINUTE })
    const past = meeting(room, { status: MeetingStatus.Scheduled, meetingScheduledDate: NOON - 90 * MINUTE })

    expect(getNextScheduled([tomorrow, past], room._id, NOON)).toBeUndefined()
  })
})

describe('getUpcomingItems', () => {
  function event (date: number, mm?: MeetingMinutes, eventId: string = generateId()): MeetingEventLink {
    const value: Partial<MeetingEventLink> = {
      _id: generateId(),
      eventId,
      title: 'Design review',
      date,
      dueDate: date + 30 * MINUTE,
      participants: [me],
      meetingId: mm?._id ?? generateId<MeetingMinutes>()
    }
    return value as MeetingEventLink
  }

  function byId (...meetings: MeetingMinutes[]): Map<Ref<MeetingMinutes>, MeetingMinutes> {
    return new Map(meetings.map((it) => [it._id, it]))
  }

  it('puts meetings about to start or overdue first', () => {
    const room = sharedRoom()
    const due = meeting(room, { status: MeetingStatus.Scheduled })
    const later = event(NOON + 60 * MINUTE)
    const soon = event(NOON + 5 * MINUTE)
    const overdue = event(NOON - 5 * MINUTE, due)

    const items = getUpcomingItems([overdue, soon, later], byId(due), NOON, 3)

    expect(items.map((it) => it.kind)).toEqual(['overdue', 'soon', 'later'])
    expect(items[0].minutes).toBe(5)
    expect(items[1].minutes).toBe(5)
  })

  it('leaves out meetings that are going on, finished or over', () => {
    const room = sharedRoom()
    const active = meeting(room, { status: MeetingStatus.Active })
    const items = getUpcomingItems(
      [event(NOON + 10 * MINUTE, active), event(NOON - 5 * MINUTE), event(NOON - 60 * MINUTE)],
      byId(active),
      NOON,
      3
    )

    expect(items).toHaveLength(0)
  })

  it('lists one copy of an event that every participant has', () => {
    const copies = [event(NOON + 60 * MINUTE, undefined, 'e1'), event(NOON + 60 * MINUTE, undefined, 'e1')]
    const items = getUpcomingItems(copies, byId(), NOON, 3)

    expect(items).toHaveLength(1)
  })

  it('keeps the limit', () => {
    const events = [1, 2, 3, 4].map((it) => event(NOON + it * 60 * MINUTE))

    expect(getUpcomingItems(events, byId(), NOON, 3)).toHaveLength(3)
  })

  it('lists every meeting without a limit', () => {
    const events = [1, 2, 3, 4, 5, 6].map((it) => event(NOON + it * 60 * MINUTE))

    expect(getUpcomingItems(events, byId(), NOON)).toHaveLength(6)
  })
})

describe('getUpcomingRange', () => {
  it('covers a week starting from the beginning of today', () => {
    const now = new Date(2026, 11, 19, 15, 22).getTime()
    const { from, to } = getUpcomingRange(now)
    expect(from).toBe(new Date(2026, 11, 19).getTime())
    expect(to).toBe(new Date(2026, 11, 26).getTime())
  })
})

describe('getShortMeetingTitle', () => {
  it('drops the date of a generated title', () => {
    expect(getShortMeetingTitle('All hands 7 December 2026')).toEqual('All hands')
    expect(getShortMeetingTitle('Meeting Room 1 17 December 2026')).toEqual('Meeting Room 1')
  })

  it('keeps titles given by people', () => {
    expect(getShortMeetingTitle('Sprint planning')).toEqual('Sprint planning')
    expect(getShortMeetingTitle('Plan for 2026')).toEqual('Plan for 2026')
  })
})

describe('formatNamesTitle', () => {
  it('joins up to two names', () => {
    expect(formatNamesTitle(['Artyom'])).toBe('Artyom')
    expect(formatNamesTitle(['Artyom', 'Charles'])).toBe('Artyom, Charles')
  })

  it('counts the rest', () => {
    expect(formatNamesTitle(['Artyom', 'Charles', 'Anna', 'Max'])).toBe('Artyom, Charles +2')
  })

  it('skips empty names', () => {
    expect(formatNamesTitle(['', 'Charles', ' '])).toBe('Charles')
    expect(formatNamesTitle([])).toBe('')
  })
})
