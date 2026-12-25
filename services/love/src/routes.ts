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

import { AccountRole, type MeasureContext, type Ref, type Timestamp, type WorkspaceUuid } from '@hcengineering/core'
import {
  MeetingStatus,
  queueEvents,
  type MeetingGuest,
  type MeetingGuestInvite,
  type QueueMeetingMessage
} from '@hcengineering/love'
import type { AuditEvent, PlatformQueueProducer } from '@hcengineering/server-core'
import { decodeToken, readToken } from '@hcengineering/server-token'
import type { Express, Request, Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { RoomServiceClient } from 'livekit-server-sdk'
import { requireMember, type LoginInfoLoader, type MemberRequest } from './auth'
import { createInviteSecret, formatInviteToken, getInviteExpiration, hashInviteSecret } from './guest-invites'
import type { GuestLobby, MeetingMember } from './guest-lobby'
import { sendLobbyResult } from './guest-responses'
import type { GuestManager } from './guests'
import { handleMemberRoomToken } from './memberToken'
import type { RecordingProcessor } from './recordings'
import { createToken, getRoomName } from './utils'
import type { WorkspaceClient } from './workspaceClient'

export interface MemberRoutesDeps {
  ctx: MeasureContext
  roomClient: Pick<RoomServiceClient, 'listRooms' | 'createRoom'>
  recordingProcessor: Pick<RecordingProcessor, 'startRecording' | 'stopRecording'>
  eventProducer: Pick<PlatformQueueProducer<QueueMeetingMessage>, 'send'>
  guestManager: Pick<GuestManager, 'createGuestToken'>
  guestLobby: Pick<GuestLobby, 'admit' | 'deny' | 'mute' | 'remove' | 'inviteRevoked'>
  getWorkspaceClient: (workspace: WorkspaceUuid) => Promise<WorkspaceClient>
  recordingEnabled: boolean
  transcriptionEnabled: boolean
  projectKey: string
  agents: string[]
  recordAudit: (ctx: MeasureContext, event: AuditEvent) => Promise<void>
  now?: () => Timestamp
  requestsPerMinute?: number
  maxActiveInvites?: number
  getLoginInfo?: LoginInfoLoader
}

export const MAX_ACTIVE_GUEST_INVITES = 20

export const MEMBER_REQUESTS_PER_MINUTE = 120

/**
 * Rate limit key of a member request: the account of a validly signed token, so that people behind one
 * address do not share a limit. Requests without a valid token share one key; they are refused anyway.
 */
export function getMemberRateLimitKey (req: Pick<Request, 'headers'>): string {
  const token = readToken(req.headers)
  if (token === undefined) return 'no-token'
  try {
    const decoded = decodeToken(token)
    return `account:${decoded.sub ?? decoded.account}:${decoded.workspace ?? ''}`
  } catch {
    return 'invalid-token'
  }
}

function toMeetingMember (member: MemberRequest): MeetingMember {
  return { workspace: member.workspaceId, meetingId: member.meetingId, account: member.loginInfo.account }
}

function readGuestId (req: Request): Ref<MeetingGuest> | undefined {
  const guestId: unknown = req.body?.guestId
  return typeof guestId === 'string' && guestId !== '' ? (guestId as Ref<MeetingGuest>) : undefined
}

/**
 * Endpoints for workspace members. Every handler here must start with `requireMember`:
 * routes.test.ts calls each registered route with tokens that are not of a member and expects a refusal.
 * Add new member endpoints here, not in main.ts, so that the test covers them.
 */
export function registerMemberRoutes (app: Pick<Express, 'post'>, deps: MemberRoutesDeps): void {
  const { ctx, roomClient, recordingProcessor, eventProducer, guestManager, guestLobby, getLoginInfo } = deps
  const now = deps.now ?? Date.now
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: deps.requestsPerMinute ?? MEMBER_REQUESTS_PER_MINUTE,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: getMemberRateLimitKey,
    validate: false,
    message: { error: 'Too many requests' }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/getToken', limiter, async (req, res) => {
    // Guests with an account of the workspace answer calls, so they get room tokens too
    const member = await requireMember(req, res, AccountRole.Guest, getLoginInfo)
    if (member === undefined) return

    await handleMemberRoomToken(req, res, member, {
      ctx,
      roomClient,
      getWorkspaceClient: deps.getWorkspaceClient,
      createToken,
      projectKey: deps.projectKey,
      agents: deps.agents
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guestToken', limiter, async (req, res) => {
    // Only members who can start calls share guest links, as in the UI
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return

    try {
      res.status(200).send({
        token: await guestManager.createGuestToken(member.meetingId, member.loginInfo)
      })
    } catch (e) {
      console.error(e)
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/startRecord', limiter, async (req, res) => {
    if (!deps.recordingEnabled) {
      res.status(403).send({ error: 'Recording is disabled on this server' })
      return
    }

    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId } = member

    const roomName = getRoomName(workspaceId, meetingId)

    try {
      await recordingProcessor.startRecording(
        roomName,
        workspaceId,
        meetingId,
        member.loginInfo,
        req.body.title ?? 'recording'
      )
      res.send()
    } catch (e) {
      console.error(e)
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/stopRecord', limiter, async (req, res) => {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId } = member

    const roomName = getRoomName(workspaceId, meetingId)

    try {
      void recordingProcessor.stopRecording(roomName, workspaceId, meetingId)
      res.send()
    } catch (e) {
      console.error(e)
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/transcription', limiter, async (req, res) => {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId } = member

    const roomName = getRoomName(workspaceId, meetingId)

    const language = req.body.language
    const transcription = req.body.transcription ?? false

    // Stopping is always allowed so that already running sessions can be finished
    if (!deps.transcriptionEnabled && transcription) {
      res.status(403).send({ error: 'Transcription is disabled on this server' })
      return
    }

    try {
      // Check if LiveKit room exists before updating transcription
      const existingRooms = await roomClient.listRooms([roomName])
      if (existingRooms === undefined || existingRooms.length === 0) {
        ctx.error('Cannot update transcription: LiveKit room does not exist', { roomName })
        res.status(404).send({ error: 'Room does not exist. Please ensure participants have joined the meeting.' })
        return
      }

      const metadata = language != null ? { transcription, language } : { transcription }
      await eventProducer.send(ctx, workspaceId, [queueEvents.updateMetadata(meetingId, roomName, metadata)])
      res.status(200).send()
    } catch (e) {
      console.error(e)
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/language', limiter, async (req, res) => {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId } = member

    const roomName = getRoomName(workspaceId, meetingId)

    const language = req.body.language

    try {
      await eventProducer.send(ctx, workspaceId, [
        queueEvents.updateMetadata(meetingId, roomName, {
          language
        })
      ])
      res.send()
    } catch (e) {
      console.error(e)
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guestInvite/create', limiter, async (req, res) => {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId, loginInfo } = member

    try {
      const wsClient = await deps.getWorkspaceClient(workspaceId)
      const meeting = await wsClient.findMeetingById(meetingId)
      if (meeting === undefined || meeting.status === MeetingStatus.Finished) {
        res.status(404).send({ error: 'meeting-not-available' })
        return
      }

      const time = now()
      const active = await wsClient.countActiveGuestInvites(meetingId, time)
      if (active >= (deps.maxActiveInvites ?? MAX_ACTIVE_GUEST_INVITES)) {
        res.status(409).send({ error: 'too-many-invites' })
        return
      }

      const secret = createInviteSecret()
      const expiresOn = getInviteExpiration(meeting, time)
      const inviteId = await wsClient.createGuestInvite(meeting, {
        kind: 'shared',
        secretHash: hashInviteSecret(secret),
        expiresOn,
        issuedBy: loginInfo.account
      })
      await deps.recordAudit(ctx, {
        event: 'meeting.guest.invite.create',
        actorAccountUuid: loginInfo.account,
        workspaceUuid: workspaceId,
        targetType: 'meeting',
        targetId: meetingId,
        inviteId,
        expiresOn
      })
      res.send({ token: formatInviteToken({ workspace: workspaceId, inviteId, secret }), inviteId, expiresOn })
    } catch (err: any) {
      ctx.error('Failed to create a guest invite', { meetingId, workspaceId, error: err?.message ?? String(err) })
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guestInvite/revoke', limiter, async (req, res) => {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    const { meetingId, workspaceId, loginInfo } = member

    const inviteId: Ref<MeetingGuestInvite> = req.body?.inviteId
    if (typeof inviteId !== 'string' || inviteId === '') {
      res.status(400).send()
      return
    }

    try {
      const wsClient = await deps.getWorkspaceClient(workspaceId)
      const invite = await wsClient.findGuestInvite(inviteId)
      if (invite === undefined || invite.attachedTo !== meetingId) {
        res.status(404).send()
        return
      }
      if (invite.revokedOn === undefined) {
        await wsClient.revokeGuestInvite(invite, loginInfo.account, now())
        await deps.recordAudit(ctx, {
          event: 'meeting.guest.invite.revoke',
          actorAccountUuid: loginInfo.account,
          workspaceUuid: workspaceId,
          targetType: 'meeting',
          targetId: meetingId,
          inviteId
        })
      }
      await guestLobby.inviteRevoked(toMeetingMember(member), inviteId)
      res.send()
    } catch (err: any) {
      ctx.error('Failed to revoke a guest invite', { meetingId, workspaceId, error: err?.message ?? String(err) })
      res.status(500).send()
    }
  })

  async function moderate (
    req: Request,
    res: Response,
    action: (member: MeetingMember) => Promise<void>
  ): Promise<void> {
    const member = await requireMember(req, res, AccountRole.User, getLoginInfo)
    if (member === undefined) return
    try {
      await action(toMeetingMember(member))
    } catch (err: any) {
      ctx.error('Failed to moderate a guest', {
        path: req.path,
        meetingId: member.meetingId,
        workspaceId: member.workspaceId,
        error: err?.message ?? String(err)
      })
      res.status(500).send()
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guest/admit', limiter, async (req, res) => {
    await moderate(req, res, async (member) => {
      const guestId = readGuestId(req)
      if (guestId === undefined && req.body?.all !== true) {
        res.status(400).send()
        return
      }
      sendLobbyResult(res, await guestLobby.admit(member, guestId))
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guest/deny', limiter, async (req, res) => {
    await moderate(req, res, async (member) => {
      const guestId = readGuestId(req)
      if (guestId === undefined) {
        res.status(400).send()
        return
      }
      sendLobbyResult(res, await guestLobby.deny(member, guestId))
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guest/mute', limiter, async (req, res) => {
    await moderate(req, res, async (member) => {
      const guestId = readGuestId(req)
      const track: unknown = req.body?.track
      if (guestId === undefined || (track !== 'microphone' && track !== 'camera')) {
        res.status(400).send()
        return
      }
      sendLobbyResult(res, await guestLobby.mute(member, guestId, track))
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- handlers catch their own errors
  app.post('/guest/remove', limiter, async (req, res) => {
    await moderate(req, res, async (member) => {
      const guestId = readGuestId(req)
      if (guestId === undefined) {
        res.status(400).send()
        return
      }
      sendLobbyResult(res, await guestLobby.remove(member, guestId))
    })
  })
}
