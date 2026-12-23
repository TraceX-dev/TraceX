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

import type { Person } from '@hcengineering/contact'
import type { AccountUuid, MeasureContext, Ref, WorkspaceUuid } from '@hcengineering/core'
import {
  getGuestIdentity,
  MeetingStatus,
  type MeetingGuest,
  type MeetingGuestInvite,
  type MeetingMinutes
} from '@hcengineering/love'
import type { AuditEvent } from '@hcengineering/server-core'
import type { ParticipantInfo } from 'livekit-server-sdk'
import {
  ADMISSION_TTL_MS,
  ALONE_GRACE_MS,
  GuestLobby,
  normalizeGuestName,
  parseGuestSession,
  REQUEST_SILENCE_MS,
  REQUEST_TTL_MS,
  type GuestSession,
  type LobbyWorkspaceClient
} from '../guest-lobby'
import { createInviteSecret, hashInviteSecret } from '../guest-invites'
import { KeyedLock } from '../keyed-lock'

jest.mock('../config', () => ({ __esModule: true, default: {} }))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const meetingId = 'meeting' as Ref<MeetingMinutes>
const inviteId = '0123456789abcdef01234567' as Ref<MeetingGuestInvite>
const account = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid
const secret = createInviteSecret()
const member = { workspace, meetingId, account }

function participant (identity: string, extra: Partial<ParticipantInfo> = {}): ParticipantInfo {
  const info: Partial<ParticipantInfo> = { identity, metadata: '', kind: 0, tracks: [], ...extra }
  return info as ParticipantInfo
}

describe('guest lobby', () => {
  let now: number
  let guests: Map<Ref<MeetingGuest>, MeetingGuest>
  let participants: ParticipantInfo[]
  let removed: string[]
  let livekitDown: boolean
  let events: AuditEvent[]
  let lobby: GuestLobby

  beforeEach(() => {
    now = Date.UTC(2026, 11, 22, 10)
    guests = new Map()
    participants = [participant('person', { metadata: JSON.stringify({ canModerate: true }) })]
    removed = []
    livekitDown = false
    events = []
    const invite: Partial<MeetingGuestInvite> = {
      _id: inviteId,
      attachedTo: meetingId,
      secretHash: hashInviteSecret(secret),
      expiresOn: now + 24 * 60 * 60 * 1000
    }
    const meeting: Partial<MeetingMinutes> = { _id: meetingId, status: MeetingStatus.Active }
    const wsClient: Partial<LobbyWorkspaceClient> = {
      findMeetingById: async () => meeting as MeetingMinutes,
      findPersonByUuid: async () => ({ _id: 'person' as Ref<Person>, name: 'Host' }),
      findGuestInvite: async () => invite as MeetingGuestInvite,
      createMeetingGuest: async (_meeting, data) => {
        const _id = guests.size.toString(16).padStart(24, '0') as Ref<MeetingGuest>
        const guest: Partial<MeetingGuest> = { _id, attachedTo: meetingId, modifiedOn: now, ...data }
        guests.set(_id, guest as MeetingGuest)
        return _id
      },
      findMeetingGuest: async (id) => guests.get(id),
      findMeetingGuests: async (_meeting, statuses) =>
        Array.from(guests.values()).filter((it) => statuses.includes(it.status)),
      updateMeetingGuest: async (guest, update) => {
        guests.set(guest._id, { ...guest, ...(update as Partial<MeetingGuest>), modifiedOn: now })
      },
      addActivityToMeeting: async () => {}
    }
    const ctx: Partial<MeasureContext> = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
    lobby = new GuestLobby({
      ctx: ctx as MeasureContext,
      roomClient: {
        listParticipants: async () => participants,
        removeParticipant: async (_room, identity) => {
          if (livekitDown) throw new Error('no answer')
          removed.push(identity)
        },
        mutePublishedTrack: jest.fn()
      },
      getWorkspaceClient: async () => wsClient as LobbyWorkspaceClient,
      createRoomToken: async () => 'room-token',
      recordAudit: async (_ctx, event) => {
        events.push(event)
      },
      maxGuests: 2,
      maxWaiting: 2,
      now: () => now
    })
  })

  afterEach(() => {
    lobby.close()
  })

  async function ask (): Promise<GuestSession> {
    const result = await lobby.request({ workspace, inviteId, secret }, { name: 'Anna', consentVersion: '1' })
    if (!result.ok) throw new Error(result.failure)
    return parseGuestSession(result.value.session) as GuestSession
  }

  async function enter (): Promise<GuestSession> {
    const session = await ask()
    await lobby.admit(member, session.id)
    participants.push(participant(getGuestIdentity(session.id)))
    await lobby.participantJoined(workspace, meetingId, session.id)
    return session
  }

  it('ends a request nobody has decided on', async () => {
    const session = await ask()
    now += REQUEST_TTL_MS
    expect(await lobby.getState(session, 0)).toEqual({ ok: true, value: { status: 'expired' } })
    expect(await lobby.admit(member, session.id)).toEqual({ ok: false, failure: 'already-decided' })
  })

  it('frees the place of a guest whose page has gone silent', async () => {
    const silent = await ask()
    const waiting = await ask()
    await expect(ask()).rejects.toThrow('lobby-full')
    now += REQUEST_SILENCE_MS - 1
    await lobby.getState(waiting, 0)
    now += 1
    await ask()
    expect(guests.get(silent.id)?.status).toBe('expired')
    expect(guests.get(waiting.id)?.status).toBe('waiting')
  })

  it('admits no more guests than allowed when two members decide at once', async () => {
    const first = await enter()
    const second = await ask()
    const third = await ask()
    const results = await Promise.all([lobby.admit(member, second.id), lobby.admit(member, third.id)])
    expect(results.filter((it) => it.ok)).toHaveLength(1)
    expect(Array.from(guests.values()).filter((it) => ['admitted', 'joined'].includes(it.status))).toHaveLength(2)
    expect(guests.get(first.id)?.status).toBe('joined')
  })

  it('disconnects guests who stay without members, after a grace period', async () => {
    const session = await enter()
    const outside = await ask()
    participants = participants.slice(1)
    await lobby.participantLeft(workspace, meetingId, { identity: 'person', disconnectReason: 0 })
    now += ALONE_GRACE_MS - 1
    await lobby.reconcile(workspace, meetingId, participants)
    expect(removed).toEqual([])

    now += 1
    await lobby.reconcile(workspace, meetingId, participants)
    expect(removed).toEqual([getGuestIdentity(session.id)])
    expect(events.map((it) => it.event)).toContain('meeting.guest.disconnect')
    expect(await lobby.getState(session, 0)).toEqual({ ok: true, value: { status: 'expired' } })
    expect(await lobby.getState(outside, 0)).toEqual({ ok: true, value: { status: 'expired' } })
  })

  it('keeps guests when a member returns in time', async () => {
    const session = await enter()
    const [host, guest] = participants
    participants = [guest]
    await lobby.participantLeft(workspace, meetingId, { identity: 'person', disconnectReason: 0 })
    now += ALONE_GRACE_MS / 2
    participants = [host, guest]
    await lobby.reconcile(workspace, meetingId, participants)
    participants = [guest]
    now += ALONE_GRACE_MS / 2
    await lobby.reconcile(workspace, meetingId, participants)
    expect(removed).toEqual([])
    expect(guests.get(session.id)?.status).toBe('joined')
  })

  it.each([
    ['an agent', participant('agent', { kind: 4 })],
    ['a member who may not moderate', participant('person-3', { metadata: JSON.stringify({ canModerate: false }) })],
    ['a recorder', participant('recorder', { kind: 2 })],
    ['a guest of an old link', participant('person-2', { metadata: JSON.stringify({ isGuest: true }) })]
  ])('does not keep guests in for %s', async (_name, other) => {
    const session = await enter()
    participants = [other, participants[1]]
    await lobby.reconcile(workspace, meetingId, participants)
    now += ALONE_GRACE_MS
    await lobby.reconcile(workspace, meetingId, participants)
    expect(removed).toEqual([getGuestIdentity(session.id)])
  })

  it('catches up with entries and exits that were missed', async () => {
    const session = await ask()
    await lobby.admit(member, session.id)
    const guest = participant(getGuestIdentity(session.id))
    await lobby.reconcile(workspace, meetingId, [participants[0], guest])
    expect(guests.get(session.id)?.status).toBe('joined')

    await lobby.reconcile(workspace, meetingId, [participants[0]])
    expect(guests.get(session.id)?.status).toBe('joined')
    now += 60 * 1000
    await lobby.reconcile(workspace, meetingId, [participants[0]])
    expect(guests.get(session.id)?.status).toBe('left')
  })

  it('does not let a guest who left return over the limit', async () => {
    const first = await enter()
    await enter()
    await lobby.participantLeft(workspace, meetingId, {
      identity: getGuestIdentity(first.id),
      disconnectReason: 0
    })
    expect(await lobby.getState(first, 0)).toMatchObject({ ok: true, value: { status: 'left', token: 'room-token' } })

    await enter()
    expect(await lobby.getState(first, 0)).toEqual({ ok: false, failure: 'meeting-full' })
    await lobby.participantJoined(workspace, meetingId, first.id)
    expect(removed).toEqual([getGuestIdentity(first.id)])
    expect(guests.get(first.id)?.status).toBe('left')
  })

  it('records a removal when the media server does not answer, and can repeat it', async () => {
    const session = await enter()
    livekitDown = true
    await expect(lobby.remove(member, session.id)).rejects.toThrow('no answer')
    expect(guests.get(session.id)?.status).toBe('removed')

    livekitDown = false
    expect((await lobby.remove(member, session.id)).ok).toBe(true)
    expect(removed).toEqual([getGuestIdentity(session.id)])
    expect(events.filter((it) => it.event === 'meeting.guest.remove')).toHaveLength(1)
  })

  it('ends an admission that was not used', async () => {
    const session = await ask()
    await lobby.admit(member, session.id)
    now += ADMISSION_TTL_MS
    await lobby.reconcile(workspace, meetingId, participants)
    expect(await lobby.getState(session, 0)).toEqual({ ok: true, value: { status: 'expired' } })
  })

  it('does not close a visit when the guest reconnects under the same identity', async () => {
    const session = await enter()
    await lobby.participantLeft(workspace, meetingId, {
      identity: getGuestIdentity(session.id),
      disconnectReason: 2
    })
    expect(guests.get(session.id)?.status).toBe('joined')
  })
})

describe('guest names', () => {
  it.each([
    ['  Anna   Weber ', 'Anna Weber'],
    ['Анна Вебер', 'Анна Вебер'],
    ['田中 太郎', '田中 太郎'],
    ['Anna\u202eretsoH', 'AnnaretsoH']
  ])('accepts %j as %j', (value, expected) => {
    expect(normalizeGuestName(value)).toBe(expected)
  })

  it.each(['', '   ', '\u200b', 'a'.repeat(65), '<i>Host</i>', 'Anna\nHost', 5, undefined])('refuses %j', (value) => {
    expect(normalizeGuestName(value)).toBeUndefined()
  })
})

describe('KeyedLock', () => {
  it('runs actions of one key in order, also after a failure', async () => {
    const lock = new KeyedLock()
    const order: string[] = []
    const failed = lock.run('a', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push('first')
      throw new Error('failed')
    })
    const second = lock.run('a', async () => {
      order.push('second')
    })
    await lock.run('b', async () => {
      order.push('other')
    })
    await expect(failed).rejects.toThrow('failed')
    await second
    expect(order).toEqual(['other', 'first', 'second'])
  })
})
