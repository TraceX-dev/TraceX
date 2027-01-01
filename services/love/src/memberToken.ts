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

import { AccountRole, roleOrder, type MeasureContext, type Ref, type WorkspaceUuid } from '@hcengineering/core'
import { MeetingStatus, type MeetingMinutes, type ParticipantMetadata, type RoomMetadata } from '@hcengineering/love'
import type { Request, Response } from 'express'
import { RoomAgentDispatch, type RoomServiceClient } from 'livekit-server-sdk'
import type { MemberRequest } from './auth'
import { getRoomName } from './utils'
import type { WorkspaceClient } from './workspaceClient'

export interface MemberRoomTokenDeps {
  ctx: MeasureContext
  roomClient: Pick<RoomServiceClient, 'listRooms' | 'createRoom'>
  getWorkspaceClient: (
    workspace: WorkspaceUuid
  ) => Promise<Pick<WorkspaceClient, 'findMeetingById' | 'findPersonByUuid'>>
  createToken: (roomName: string, identity: string, name: string, metadata?: string) => Promise<string>
  projectKey: string
  agents: string[]
  // A meeting created by the client right before it asks for a token may take a moment to become visible
  meetingLookupAttempts?: number
  meetingLookupDelayMs?: number
}

function coordinate (value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : -1
}

/**
 * Issue a LiveKit token of a meeting room to a workspace member.
 * The participant identity and name come from the member's own Person, never from the request body,
 * and only an existing meeting of the member's workspace that has not finished can be joined.
 */
export async function handleMemberRoomToken (
  req: Request,
  res: Response,
  member: MemberRequest,
  deps: MemberRoomTokenDeps
): Promise<void> {
  const { ctx, roomClient } = deps
  const { meetingId, workspaceId, loginInfo } = member

  try {
    const wsClient = await deps.getWorkspaceClient(workspaceId)

    const meeting = await findMeeting(wsClient, meetingId, deps)
    if (meeting === undefined) {
      res.status(404).send()
      return
    }
    if (meeting.status === MeetingStatus.Finished) {
      res.status(403).send({ error: 'Meeting has already finished.' })
      return
    }

    const person = await wsClient.findPersonByUuid(loginInfo.account)
    if (person === undefined) {
      ctx.warn('No person for the account requesting a room token', { account: loginInfo.account, workspaceId })
      res.status(403).send()
      return
    }

    const roomName = getRoomName(workspaceId, meetingId)
    const rooms = await roomClient.listRooms([roomName])
    // TODO: Retry creation
    if (rooms === undefined || rooms.length === 0) {
      ctx.info('Creating room', { roomName })
      try {
        await roomClient.createRoom({
          metadata: JSON.stringify({
            projectKey: deps.projectKey,
            workspaceId,
            meetingId
          } satisfies RoomMetadata),
          departureTimeout: 3,
          name: roomName,
          agents: deps.agents.map((it) => new RoomAgentDispatch({ agentName: it }))
        })
      } catch (err: any) {
        ctx.error('Error creating room', { roomName, error: err?.message ?? String(err) })
      }
    }

    const metadata: ParticipantMetadata = {
      x: coordinate(req.body?.x),
      y: coordinate(req.body?.y),
      canModerate: roleOrder[loginInfo.role] >= roleOrder[AccountRole.User]
    }
    res.send(await deps.createToken(roomName, person._id, person.name, JSON.stringify(metadata)))
  } catch (err: any) {
    ctx.error('Failed to issue a room token', { meetingId, workspaceId, error: err?.message ?? String(err) })
    res.status(500).send()
  }
}

async function findMeeting (
  wsClient: Pick<WorkspaceClient, 'findMeetingById'>,
  meetingId: Ref<MeetingMinutes>,
  deps: MemberRoomTokenDeps
): Promise<MeetingMinutes | undefined> {
  const attempts = deps.meetingLookupAttempts ?? 5
  const delay = deps.meetingLookupDelayMs ?? 200
  for (let attempt = 1; ; attempt++) {
    const meeting = await wsClient.findMeetingById(meetingId)
    if (meeting !== undefined || attempt >= attempts) return meeting
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
}
