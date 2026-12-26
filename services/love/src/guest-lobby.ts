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

import type { AccountUuid, MeasureContext, Ref, Timestamp, WorkspaceUuid } from '@hcengineering/core'
import love, {
  getGuestIdentity,
  MeetingStatus,
  parseGuestIdentity,
  type MeetingGuest,
  type MeetingGuestInvite,
  type MeetingMinutes,
  type ParticipantMetadata
} from '@hcengineering/love'
import type { AuditEvent } from '@hcengineering/server-core'
import { TrackSource, type ParticipantInfo, type RoomServiceClient } from 'livekit-server-sdk'
import { isInviteUsable, type InviteToken } from './guest-invites'
import { KeyedLock } from './keyed-lock'
import {
  createSecret,
  formatSecretToken,
  hashSecret,
  matchesSecretHash,
  parseSecretToken,
  type SecretToken
} from './secret-token'
import { getRoomName, parseParticipantMetadata } from './utils'
import type { WorkspaceClient } from './workspaceClient'

/** Version of the recording consent text a guest accepts; change it together with the text. */
export const GUEST_CONSENT_VERSION = '1'

export const GUEST_NAME_MAX_LENGTH = 64

/** A request without a decision ends after this time. */
export const REQUEST_TTL_MS = 10 * 60 * 1000

/** A request ends when the page of the guest stops asking for its status. */
export const REQUEST_SILENCE_MS = 60 * 1000

/** A guest who was refused can ask again after this time. */
export const DENIED_RETRY_MS = 60 * 1000

/** An admission that was not used to enter the room ends after this time. */
export const ADMISSION_TTL_MS = 5 * 60 * 1000

/** Guests may stay in a room without workspace members for this long. */
export const ALONE_GRACE_MS = 30 * 1000

/** A guest who has just entered may be missing from a list of participants that was read a moment earlier. */
const JOIN_SETTLE_MS = 10 * 1000

const DECISION_POLL_MS = 5 * 1000

/** Values of the LiveKit protocol enums `ParticipantInfo.Kind` and `DisconnectReason`, which the SDK does not export. */
const STANDARD_PARTICIPANT_KIND = 0
const DUPLICATE_IDENTITY_REASON = 2

export type GuestTrack = 'microphone' | 'camera'

export type GuestSession = SecretToken<MeetingGuest>

export type LobbyFailure =
  | 'invalid-invite'
  | 'invalid-session'
  | 'not-started'
  | 'removed'
  | 'try-later'
  | 'lobby-full'
  | 'meeting-full'
  | 'not-in-meeting'
  | 'not-found'
  | 'already-decided'

export type LobbyResult<T> = { ok: true, value: T } | { ok: false, failure: LobbyFailure }

export interface GuestRequest {
  name: string
  consentVersion: string
  previous?: GuestSession
  ipAddress?: string
  userAgent?: string
}

export interface GuestState {
  status: MeetingGuest['status']
  token?: string
}

export interface MeetingMember {
  workspace: WorkspaceUuid
  meetingId: Ref<MeetingMinutes>
  account: AccountUuid
}

export type LobbyWorkspaceClient = Pick<
  WorkspaceClient,
  | 'findMeetingById'
  | 'findPersonByUuid'
  | 'findGuestInvite'
  | 'createMeetingGuest'
  | 'findMeetingGuest'
  | 'findMeetingGuests'
  | 'updateMeetingGuest'
  | 'addActivityToMeeting'
>

export interface GuestLobbyDeps {
  ctx: MeasureContext
  roomClient: Pick<RoomServiceClient, 'listParticipants' | 'removeParticipant' | 'mutePublishedTrack'>
  getWorkspaceClient: (workspace: WorkspaceUuid) => Promise<LobbyWorkspaceClient>
  createRoomToken: (roomName: string, identity: string, name: string, metadata: ParticipantMetadata) => Promise<string>
  recordAudit: (ctx: MeasureContext, event: AuditEvent) => Promise<void>
  maxGuests: number
  maxWaiting: number
  now?: () => Timestamp
}

const DIRECTION_CHARACTERS = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g

/** The name of a guest as it may be shown to others, undefined when it is not acceptable. */
export function normalizeGuestName (value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const name = value.normalize('NFC').replace(DIRECTION_CHARACTERS, '').trim().replace(/ +/g, ' ')
  if (name === '' || name.length > GUEST_NAME_MAX_LENGTH || /[\p{Cc}\p{Zl}\p{Zp}<>]/u.test(name)) return undefined
  return name
}

export function parseGuestSession (value: unknown): GuestSession | undefined {
  return parseSecretToken<MeetingGuest>(value)
}

/** Whether a participant is a person of the workspace: not a guest, an agent or a recorder. */
export function isWorkspaceParticipant (participant: ParticipantInfo): boolean {
  return (
    participant.kind === STANDARD_PARTICIPANT_KIND &&
    parseGuestIdentity(participant.identity) === undefined &&
    parseParticipantMetadata(participant.metadata).isGuest !== true
  )
}

/** Whether a participant lets guests stay in the room: a member who may moderate them. */
function isModerator (participant: ParticipantInfo): boolean {
  return isWorkspaceParticipant(participant) && parseParticipantMetadata(participant.metadata).canModerate === true
}

/**
 * Whether a guest may be in the room by the admission they have. A finished meeting can be held again,
 * and guests of the previous time need a new admission then.
 */
function isAdmitted (guest: MeetingGuest, meeting: MeetingMinutes): boolean {
  return (
    meeting.status === MeetingStatus.Active &&
    ['admitted', 'joined', 'left'].includes(guest.status) &&
    guest.closedOn === undefined
  )
}

function fail (failure: LobbyFailure): { ok: false, failure: LobbyFailure } {
  return { ok: false, failure }
}

function findGuests (participants: ParticipantInfo[]): Ref<MeetingGuest>[] {
  return participants
    .map((it) => parseGuestIdentity(it.identity))
    .filter((it): it is Ref<MeetingGuest> => it !== undefined)
}

function isNotFound (err: any): boolean {
  return err?.status === 404 || err?.code === 'not_found'
}

/**
 * Decides who of the guests enters a meeting and keeps their records.
 * A guest gets a room token only after a workspace member who is in the meeting has admitted them.
 * Changes of one meeting are made one after another, so limits and decisions do not race within this service.
 */
export class GuestLobby {
  private readonly lock = new KeyedLock()
  private readonly lastSeen = new Map<Ref<MeetingGuest>, Timestamp>()
  private readonly waiters = new Map<Ref<MeetingGuest>, Set<() => void>>()
  private readonly aloneSince = new Map<string, Timestamp>()
  private readonly aloneTimers = new Map<string, NodeJS.Timeout>()
  private readonly now: () => Timestamp
  private closed = false

  constructor (private readonly deps: GuestLobbyDeps) {
    this.now = deps.now ?? Date.now
  }

  close (): void {
    this.closed = true
    for (const timer of this.aloneTimers.values()) clearTimeout(timer)
    this.aloneTimers.clear()
    for (const guest of Array.from(this.waiters.keys())) this.wake(guest)
  }

  async request (invite: InviteToken, request: GuestRequest): Promise<LobbyResult<{ session: string }>> {
    const { workspace } = invite
    const wsClient = await this.deps.getWorkspaceClient(workspace)
    const found = await wsClient.findGuestInvite(invite.inviteId)
    if (found === undefined) return fail('invalid-invite')

    return await this.locked(workspace, found.attachedTo, async () => {
      const current = await wsClient.findGuestInvite(invite.inviteId)
      const meeting = await wsClient.findMeetingById(found.attachedTo)
      const now = this.now()
      if (current === undefined || meeting === undefined || !isInviteUsable(current, meeting, invite.secret, now)) {
        return fail('invalid-invite')
      }
      if (meeting.status !== MeetingStatus.Active) return fail('not-started')

      const refusal = await this.closePreviousRequest(wsClient, workspace, meeting._id, request.previous)
      if (refusal !== undefined) return fail(refusal)

      const guests = await this.findCurrentGuests(wsClient, meeting._id)
      if (guests.filter((it) => it.status === 'waiting').length >= this.deps.maxWaiting) return fail('lobby-full')

      this.forgetOldRequests()
      const secret = createSecret()
      const guestId = await wsClient.createMeetingGuest(meeting, {
        name: request.name,
        invite: current._id,
        status: 'waiting',
        sessionHash: hashSecret(secret),
        requestedOn: now,
        consentOn: now,
        consentVersion: request.consentVersion
      })
      this.lastSeen.set(guestId, now)
      await this.audit('meeting.guest.request', workspace, meeting._id, {
        guestId,
        guestName: request.name,
        inviteId: current._id,
        consentVersion: request.consentVersion,
        ipAddress: request.ipAddress,
        userAgent: request.userAgent
      })
      return { ok: true, value: { session: formatSecretToken<MeetingGuest>({ workspace, id: guestId, secret }) } }
    })
  }

  /** The guest of a session, undefined when the session is not valid. */
  async findGuest (session: GuestSession): Promise<MeetingGuest | undefined> {
    const wsClient = await this.deps.getWorkspaceClient(session.workspace)
    const guest = await wsClient.findMeetingGuest(session.id)
    return guest !== undefined && matchesSecretHash(session.secret, guest.sessionHash) ? guest : undefined
  }

  /**
   * State of a guest. While the guest waits, the answer is held for up to `holdMs` until there is a decision.
   * An admitted guest gets a room token every time, so a lost connection does not need another admission.
   */
  async getState (
    session: GuestSession,
    holdMs: number,
    isAbandoned: () => boolean = () => false
  ): Promise<LobbyResult<GuestState>> {
    const until = this.now() + holdMs
    while (true) {
      const guest = await this.findGuest(session)
      if (guest === undefined) return fail('invalid-session')

      if (guest.status === 'waiting') {
        const now = this.now()
        if (now - guest.requestedOn >= REQUEST_TTL_MS) {
          return { ok: true, value: { status: await this.expire(session.workspace, guest) } }
        }
        this.lastSeen.set(guest._id, now)
        if (now >= until || this.closed || isAbandoned()) return { ok: true, value: { status: 'waiting' } }
        await this.waitForDecision(guest._id, Math.min(until - now, DECISION_POLL_MS))
        continue
      }
      return await this.describeDecision(session.workspace, guest)
    }
  }

  async cancel (session: GuestSession): Promise<LobbyResult<undefined>> {
    const found = await this.findGuest(session)
    if (found === undefined) return fail('invalid-session')
    await this.locked(session.workspace, found.attachedTo, async () => {
      const wsClient = await this.deps.getWorkspaceClient(session.workspace)
      const guest = await wsClient.findMeetingGuest(session.id)
      if (guest?.status === 'waiting') await this.setStatus(wsClient, guest, { status: 'cancelled' })
    })
    return { ok: true, value: undefined }
  }

  /** Admit one guest, or everybody who waits when `guestId` is not given. */
  async admit (
    member: MeetingMember,
    guestId?: Ref<MeetingGuest>
  ): Promise<LobbyResult<{ admitted: Ref<MeetingGuest>[] }>> {
    return await this.asPresentMember(member, async (wsClient) => {
      const guests = await this.findCurrentGuests(wsClient, member.meetingId)
      const waiting = guests.filter((it) => it.status === 'waiting').sort((a, b) => a.requestedOn - b.requestedOn)
      const chosen = guestId === undefined ? waiting : waiting.filter((it) => it._id === guestId)
      if (guestId !== undefined && chosen.length === 0) {
        return fail(await this.explainMissingRequest(wsClient, member.meetingId, guestId))
      }

      const free = Math.max(0, this.deps.maxGuests - (guests.length - waiting.length))
      if (chosen.length > 0 && free === 0) return fail('meeting-full')

      const admitted: Ref<MeetingGuest>[] = []
      for (const guest of chosen.slice(0, free)) {
        await this.setStatus(wsClient, guest, {
          status: 'admitted',
          decidedOn: this.now(),
          decidedBy: member.account
        })
        await this.auditDecision('meeting.guest.admit', member, guest)
        admitted.push(guest._id)
      }
      return { ok: true, value: { admitted } }
    })
  }

  async deny (member: MeetingMember, guestId: Ref<MeetingGuest>): Promise<LobbyResult<undefined>> {
    return await this.asPresentMember(member, async (wsClient) => {
      const guest = await wsClient.findMeetingGuest(guestId)
      if (guest?.attachedTo !== member.meetingId) return fail('not-found')
      if (guest.status !== 'waiting') return fail('already-decided')
      await this.setStatus(wsClient, guest, { status: 'denied', decidedOn: this.now(), decidedBy: member.account })
      await this.auditDecision('meeting.guest.deny', member, guest)
      return { ok: true, value: undefined }
    })
  }

  async mute (member: MeetingMember, guestId: Ref<MeetingGuest>, track: GuestTrack): Promise<LobbyResult<undefined>> {
    return await this.asPresentMember(member, async (wsClient, participants) => {
      const guest = await wsClient.findMeetingGuest(guestId)
      const identity = getGuestIdentity(guestId)
      const participant = participants.find((it) => it.identity === identity)
      if (guest?.attachedTo !== member.meetingId || participant === undefined) return fail('not-found')

      const source = track === 'microphone' ? TrackSource.MICROPHONE : TrackSource.CAMERA
      const roomName = getRoomName(member.workspace, member.meetingId)
      for (const published of participant.tracks) {
        if (published.source === source && !published.muted) {
          await this.deps.roomClient.mutePublishedTrack(roomName, identity, published.sid, true)
        }
      }
      await this.auditDecision('meeting.guest.mute', member, guest, { track })
      return { ok: true, value: undefined }
    })
  }

  /**
   * Remove a guest who was admitted. The session of the guest cannot be used to enter or to ask again.
   * The call can be repeated when the media server did not answer.
   */
  async remove (member: MeetingMember, guestId: Ref<MeetingGuest>): Promise<LobbyResult<undefined>> {
    return await this.asPresentMember(member, async (wsClient) => {
      const guest = await wsClient.findMeetingGuest(guestId)
      if (guest?.attachedTo !== member.meetingId) return fail('not-found')
      if (!['admitted', 'joined', 'left', 'removed'].includes(guest.status)) return fail('already-decided')
      if (guest.status !== 'removed') {
        const now = this.now()
        await this.setStatus(wsClient, guest, {
          status: 'removed',
          decidedOn: now,
          decidedBy: member.account,
          ...(guest.status === 'joined' ? { leftOn: now } : {})
        })
        await this.auditDecision('meeting.guest.remove', member, guest)
      }
      await this.disconnect(getRoomName(member.workspace, member.meetingId), guestId)
      return { ok: true, value: undefined }
    })
  }

  /** Refuse everybody who waits by an invite that has been revoked. */
  async inviteRevoked (member: MeetingMember, invite: Ref<MeetingGuestInvite>): Promise<void> {
    await this.locked(member.workspace, member.meetingId, async () => {
      const wsClient = await this.deps.getWorkspaceClient(member.workspace)
      for (const guest of await wsClient.findMeetingGuests(member.meetingId, ['waiting'])) {
        if (guest.invite !== invite) continue
        await this.setStatus(wsClient, guest, { status: 'denied', decidedOn: this.now(), decidedBy: member.account })
        await this.auditDecision('meeting.guest.deny', member, guest)
      }
    })
  }

  /** A guest entered the room. Whoever is not admitted now is put out, whatever token they came with. */
  async participantJoined (
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    guestId: Ref<MeetingGuest>
  ): Promise<void> {
    await this.locked(workspace, meetingId, async () => {
      const wsClient = await this.deps.getWorkspaceClient(workspace)
      const guest = await wsClient.findMeetingGuest(guestId)
      const meeting = await wsClient.findMeetingById(meetingId)
      if (
        guest?.attachedTo !== meetingId ||
        meeting === undefined ||
        !isAdmitted(guest, meeting) ||
        (guest.status === 'left' && !(await this.hasPlace(wsClient, meetingId)))
      ) {
        this.deps.ctx.warn('Disconnecting a guest who is not admitted', { meetingId, guestId, status: guest?.status })
        await this.disconnect(getRoomName(workspace, meetingId), guestId)
        return
      }
      if (guest.status === 'joined') return

      await this.setStatus(wsClient, guest, { status: 'joined', joinedOn: guest.joinedOn ?? this.now() })
      await this.recordVisit(wsClient, workspace, guest, 'joined')
    })
  }

  /** Someone left the room: close the visit of a guest and see whether guests stay without workspace members. */
  async participantLeft (
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    participant: Pick<ParticipantInfo, 'identity' | 'disconnectReason'>
  ): Promise<void> {
    const guestId = parseGuestIdentity(participant.identity)
    if (guestId !== undefined && participant.disconnectReason !== DUPLICATE_IDENTITY_REASON) {
      await this.locked(workspace, meetingId, async () => {
        const wsClient = await this.deps.getWorkspaceClient(workspace)
        const guest = await wsClient.findMeetingGuest(guestId)
        if (guest?.attachedTo === meetingId && guest.status === 'joined') {
          await this.closeVisit(wsClient, workspace, guest)
        }
      })
    }
    await this.checkAlone(workspace, meetingId)
  }

  /** Bring the records of a meeting in line with its room, for events that were missed. */
  async reconcile (
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    participants: ParticipantInfo[]
  ): Promise<void> {
    const present = new Set<Ref<MeetingGuest>>()
    for (const participant of participants) {
      const guestId = parseGuestIdentity(participant.identity)
      if (guestId === undefined) continue
      present.add(guestId)
      await this.participantJoined(workspace, meetingId, guestId)
    }

    await this.locked(workspace, meetingId, async () => {
      const wsClient = await this.deps.getWorkspaceClient(workspace)
      for (const guest of await this.findCurrentGuests(wsClient, meetingId)) {
        if (present.has(guest._id)) continue
        const now = this.now()
        if (guest.status === 'joined' && now - guest.modifiedOn >= JOIN_SETTLE_MS) {
          await this.closeVisit(wsClient, workspace, guest)
        } else if (guest.status === 'admitted' && now - (guest.decidedOn ?? 0) >= ADMISSION_TTL_MS) {
          await this.setStatus(wsClient, guest, { status: 'expired' })
        }
      }
    })
    await this.checkAlone(workspace, meetingId, participants)
  }

  private async checkAlone (
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    known?: ParticipantInfo[]
  ): Promise<void> {
    const roomName = getRoomName(workspace, meetingId)
    const participants = known ?? (await this.listParticipants(roomName))
    if (findGuests(participants).length === 0 || participants.some(isModerator)) {
      this.aloneSince.delete(roomName)
      this.cancelAloneTimer(roomName)
      return
    }

    const now = this.now()
    const since = this.aloneSince.get(roomName)
    if (since === undefined) this.aloneSince.set(roomName, now)
    if (since === undefined || now - since < ALONE_GRACE_MS) {
      this.scheduleAloneCheck(workspace, meetingId, ALONE_GRACE_MS - (now - (since ?? now)))
      return
    }

    this.aloneSince.delete(roomName)
    this.cancelAloneTimer(roomName)
    await this.disconnectAll(workspace, meetingId)
  }

  private scheduleAloneCheck (workspace: WorkspaceUuid, meetingId: Ref<MeetingMinutes>, delay: number): void {
    const roomName = getRoomName(workspace, meetingId)
    if (this.aloneTimers.has(roomName)) return
    const timer = setTimeout(() => {
      this.aloneTimers.delete(roomName)
      this.checkAlone(workspace, meetingId).catch((err) => {
        this.deps.ctx.error('Failed to check a room for guests without members', {
          roomName,
          error: err?.message ?? String(err)
        })
      })
    }, delay)
    timer.unref()
    this.aloneTimers.set(roomName, timer)
  }

  private cancelAloneTimer (roomName: string): void {
    clearTimeout(this.aloneTimers.get(roomName))
    this.aloneTimers.delete(roomName)
  }

  private async disconnectAll (workspace: WorkspaceUuid, meetingId: Ref<MeetingMinutes>): Promise<void> {
    const roomName = getRoomName(workspace, meetingId)
    await this.locked(workspace, meetingId, async () => {
      const participants = await this.listParticipants(roomName)
      if (participants.some(isModerator)) return
      const inRoom = findGuests(participants)
      const wsClient = await this.deps.getWorkspaceClient(workspace)
      for (const guest of await wsClient.findMeetingGuests(meetingId, ['waiting', 'admitted', 'joined'])) {
        const leftOn = guest.status === 'joined' ? { leftOn: this.now() } : {}
        await this.setStatus(wsClient, guest, { status: 'expired', ...leftOn })
      }
      await this.audit('meeting.guest.disconnect', workspace, meetingId, { guestCount: inRoom.length })
      for (const guestId of inRoom) {
        await this.disconnect(roomName, guestId)
      }
    })
  }

  private async disconnect (roomName: string, guestId: Ref<MeetingGuest>): Promise<void> {
    try {
      await this.deps.roomClient.removeParticipant(roomName, getGuestIdentity(guestId), {
        revokeTokenTs: BigInt(Math.floor(this.now() / 1000) + 1)
      })
    } catch (err: any) {
      if (!isNotFound(err)) throw err
    }
  }

  private async describeDecision (workspace: WorkspaceUuid, guest: MeetingGuest): Promise<LobbyResult<GuestState>> {
    if (!['admitted', 'joined', 'left'].includes(guest.status)) return { ok: true, value: { status: guest.status } }
    const wsClient = await this.deps.getWorkspaceClient(workspace)
    const meeting = await wsClient.findMeetingById(guest.attachedTo)
    if (meeting === undefined || !isAdmitted(guest, meeting)) return { ok: true, value: { status: 'expired' } }
    if (guest.status === 'left' && !(await this.hasPlace(wsClient, meeting._id))) return fail('meeting-full')
    const token = await this.deps.createRoomToken(
      getRoomName(workspace, guest.attachedTo),
      getGuestIdentity(guest._id),
      guest.name,
      { isGuest: true }
    )
    return { ok: true, value: { status: guest.status, token } }
  }

  /** Whether one more guest fits: a guest who has left gives their place away and needs a free one to return. */
  private async hasPlace (wsClient: LobbyWorkspaceClient, meetingId: Ref<MeetingMinutes>): Promise<boolean> {
    return (await wsClient.findMeetingGuests(meetingId, ['admitted', 'joined'])).length < this.deps.maxGuests
  }

  private async closePreviousRequest (
    wsClient: LobbyWorkspaceClient,
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    previous: GuestSession | undefined
  ): Promise<LobbyFailure | undefined> {
    if (previous === undefined || previous.workspace !== workspace) return undefined
    const guest = await this.findGuest(previous)
    if (guest?.attachedTo !== meetingId) return undefined
    if (guest.status === 'removed') return 'removed'
    if (guest.status === 'denied' && this.now() - (guest.decidedOn ?? 0) < DENIED_RETRY_MS) return 'try-later'
    if (guest.status === 'waiting') await this.setStatus(wsClient, guest, { status: 'cancelled' })
    return undefined
  }

  /** Guests who wait, are admitted or are in the room; requests that nobody waits for any more are closed. */
  private async findCurrentGuests (
    wsClient: LobbyWorkspaceClient,
    meetingId: Ref<MeetingMinutes>
  ): Promise<MeetingGuest[]> {
    const guests = await wsClient.findMeetingGuests(meetingId, ['waiting', 'admitted', 'joined'])
    const result: MeetingGuest[] = []
    for (const guest of guests) {
      if (guest.status === 'waiting' && this.isAbandoned(guest)) {
        await this.setStatus(wsClient, guest, { status: 'expired' })
      } else {
        result.push(guest)
      }
    }
    return result
  }

  private forgetOldRequests (): void {
    const now = this.now()
    for (const [guest, seen] of this.lastSeen) {
      if (now - seen >= REQUEST_TTL_MS) this.lastSeen.delete(guest)
    }
  }

  private isAbandoned (guest: MeetingGuest): boolean {
    const now = this.now()
    const seen = this.lastSeen.get(guest._id)
    return now - guest.requestedOn >= REQUEST_TTL_MS || (seen !== undefined && now - seen >= REQUEST_SILENCE_MS)
  }

  private async expire (workspace: WorkspaceUuid, found: MeetingGuest): Promise<MeetingGuest['status']> {
    return await this.locked(workspace, found.attachedTo, async () => {
      const wsClient = await this.deps.getWorkspaceClient(workspace)
      const guest = await wsClient.findMeetingGuest(found._id)
      if (guest === undefined) return 'expired'
      if (guest.status !== 'waiting') return guest.status
      await this.setStatus(wsClient, guest, { status: 'expired' })
      return 'expired'
    })
  }

  private async explainMissingRequest (
    wsClient: LobbyWorkspaceClient,
    meetingId: Ref<MeetingMinutes>,
    guestId: Ref<MeetingGuest>
  ): Promise<LobbyFailure> {
    const guest = await wsClient.findMeetingGuest(guestId)
    return guest?.attachedTo === meetingId ? 'already-decided' : 'not-found'
  }

  private async asPresentMember<T>(
    member: MeetingMember,
    action: (wsClient: LobbyWorkspaceClient, participants: ParticipantInfo[]) => Promise<LobbyResult<T>>
  ): Promise<LobbyResult<T>> {
    return await this.locked(member.workspace, member.meetingId, async () => {
      const wsClient = await this.deps.getWorkspaceClient(member.workspace)
      const person = await wsClient.findPersonByUuid(member.account)
      const participants = await this.listParticipants(getRoomName(member.workspace, member.meetingId))
      const present = participants.some((it) => it.identity === person?._id && isWorkspaceParticipant(it))
      if (person === undefined || !present) return fail('not-in-meeting')
      return await action(wsClient, participants)
    })
  }

  private async listParticipants (roomName: string): Promise<ParticipantInfo[]> {
    try {
      return await this.deps.roomClient.listParticipants(roomName)
    } catch (err: any) {
      if (isNotFound(err)) return []
      throw err
    }
  }

  private async closeVisit (
    wsClient: LobbyWorkspaceClient,
    workspace: WorkspaceUuid,
    guest: MeetingGuest
  ): Promise<void> {
    await this.setStatus(wsClient, guest, { status: 'left', leftOn: this.now() })
    await this.recordVisit(wsClient, workspace, guest, 'left')
  }

  private async recordVisit (
    wsClient: LobbyWorkspaceClient,
    workspace: WorkspaceUuid,
    guest: MeetingGuest,
    kind: 'joined' | 'left'
  ): Promise<void> {
    await this.audit(kind === 'joined' ? 'meeting.guest.join' : 'meeting.guest.leave', workspace, guest.attachedTo, {
      guestId: guest._id,
      guestName: guest.name
    })
    await wsClient.addActivityToMeeting(
      kind === 'joined' ? love.string.JoinedMeeting : love.string.LeaveParticipant,
      guest.attachedTo,
      { name: guest.name }
    )
  }

  private async setStatus (
    wsClient: LobbyWorkspaceClient,
    guest: MeetingGuest,
    update: Parameters<LobbyWorkspaceClient['updateMeetingGuest']>[1]
  ): Promise<void> {
    await wsClient.updateMeetingGuest(guest, update)
    this.lastSeen.delete(guest._id)
    this.wake(guest._id)
  }

  private async waitForDecision (guest: Ref<MeetingGuest>, ms: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const waiters = this.waiters.get(guest) ?? new Set()
      const done = (): void => {
        clearTimeout(timer)
        waiters.delete(done)
        if (waiters.size === 0) this.waiters.delete(guest)
        resolve()
      }
      const timer = setTimeout(done, ms)
      waiters.add(done)
      this.waiters.set(guest, waiters)
    })
  }

  private wake (guest: Ref<MeetingGuest>): void {
    for (const done of Array.from(this.waiters.get(guest) ?? [])) done()
  }

  private async locked<T>(
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    action: () => Promise<T>
  ): Promise<T> {
    return await this.lock.run(getRoomName(workspace, meetingId), action)
  }

  private async auditDecision (
    event: AuditEvent['event'],
    member: MeetingMember,
    guest: MeetingGuest,
    extra: Record<string, string> = {}
  ): Promise<void> {
    await this.audit(event, member.workspace, member.meetingId, {
      actorAccountUuid: member.account,
      guestId: guest._id,
      guestName: guest.name,
      ...extra
    })
  }

  private async audit (
    event: AuditEvent['event'],
    workspace: WorkspaceUuid,
    meetingId: Ref<MeetingMinutes>,
    attributes: Record<string, string | number | undefined>
  ): Promise<void> {
    await this.deps.recordAudit(this.deps.ctx, {
      event,
      workspaceUuid: workspace,
      targetType: 'meeting',
      targetId: meetingId,
      ...attributes
    })
  }
}
