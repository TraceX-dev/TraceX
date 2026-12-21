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

import { AccountRole, type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { queueEvents, type QueueMeetingMessage } from '@hcengineering/love'
import type { PlatformQueueProducer } from '@hcengineering/server-core'
import type { Express } from 'express'
import type { RoomServiceClient } from 'livekit-server-sdk'
import { requireMember, type LoginInfoLoader } from './auth'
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
  getWorkspaceClient: (workspace: WorkspaceUuid) => Promise<WorkspaceClient>
  recordingEnabled: boolean
  transcriptionEnabled: boolean
  projectKey: string
  agents: string[]
  getLoginInfo?: LoginInfoLoader
}

/**
 * Endpoints for workspace members. Every handler here must start with `requireMember`:
 * routes.test.ts calls each registered route with tokens that are not of a member and expects a refusal.
 * Add new member endpoints here, not in main.ts, so that the test covers them.
 */
export function registerMemberRoutes (app: Pick<Express, 'post'>, deps: MemberRoutesDeps): void {
  const { ctx, roomClient, recordingProcessor, eventProducer, guestManager, getLoginInfo } = deps

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/getToken', async (req, res) => {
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

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/guestToken', async (req, res) => {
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

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/startRecord', async (req, res) => {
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

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/stopRecord', async (req, res) => {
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

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/transcription', async (req, res) => {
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

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/language', async (req, res) => {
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
}
