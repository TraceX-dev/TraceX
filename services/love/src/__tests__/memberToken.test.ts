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
import type { WorkspaceLoginInfo } from '@hcengineering/account-client'
import { AccountRole, type MeasureContext, type Ref, type AccountUuid, type WorkspaceUuid } from '@hcengineering/core'
import type { Person } from '@hcengineering/contact'
import { MeetingStatus, type MeetingMinutes } from '@hcengineering/love'
import type { Request, Response } from 'express'
import type { MemberRequest } from '../auth'
import { handleMemberRoomToken, type MemberRoomTokenDeps } from '../memberToken'

jest.mock('../config', () => ({ __esModule: true, default: {} }))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const account = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid
const meetingId = 'meeting' as Ref<MeetingMinutes>
const person = { _id: 'person-of-account' as Ref<Person>, name: 'Doe,Jane' }

const member: MemberRequest = {
  meetingId,
  workspaceId: workspace,
  loginInfo: { account, workspace, role: AccountRole.User } as unknown as WorkspaceLoginInfo
}

function response (): Response & { statusCode?: number, body?: unknown } {
  const res: any = {}
  res.status = jest.fn((code: number) => {
    res.statusCode = code
    return res
  })
  res.send = jest.fn((body?: unknown) => {
    res.body = body
    return res
  })
  return res
}

function setup (
  meeting: Partial<MeetingMinutes> | undefined,
  hasPerson = true
): MemberRoomTokenDeps & {
  createToken: jest.Mock
  findMeetingById: jest.Mock
} {
  const findMeetingById = jest.fn(async () => meeting as MeetingMinutes | undefined)
  const createToken = jest.fn(async () => 'room-token')
  return {
    ctx: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext,
    roomClient: { listRooms: jest.fn(async () => [{ name: 'room' }] as any), createRoom: jest.fn() },
    getWorkspaceClient: async () => ({
      findMeetingById,
      findPersonByUuid: jest.fn(async () => (hasPerson ? person : undefined))
    }),
    createToken,
    findMeetingById,
    projectKey: 'test',
    agents: [],
    meetingLookupAttempts: 2,
    meetingLookupDelayMs: 0
  }
}

describe('handleMemberRoomToken', () => {
  it('uses the identity and name of the member, not the ones in the request', async () => {
    const deps = setup({ _id: meetingId, status: MeetingStatus.Active })
    const req = { body: { meetingId, _id: 'someone-else', participantName: 'CEO', x: 2, y: 3 } } as unknown as Request
    const res = response()

    await handleMemberRoomToken(req, res, member, deps)

    expect(deps.createToken).toHaveBeenCalledWith(
      `${workspace}_${meetingId}`,
      person._id,
      person.name,
      JSON.stringify({ x: 2, y: 3, canModerate: true })
    )
    expect(res.body).toBe('room-token')
  })

  it('ignores coordinates that are not numbers', async () => {
    const deps = setup({ _id: meetingId, status: MeetingStatus.Active })
    await handleMemberRoomToken({ body: { x: '1', y: null } } as unknown as Request, response(), member, deps)
    expect(deps.createToken.mock.calls[0][3]).toBe(JSON.stringify({ x: -1, y: -1, canModerate: true }))
  })

  it('refuses a meeting that is not in the workspace', async () => {
    const deps = setup(undefined)
    const res = response()
    await handleMemberRoomToken({ body: {} } as unknown as Request, res, member, deps)
    expect(res.statusCode).toBe(404)
    expect(deps.createToken).not.toHaveBeenCalled()
    expect(deps.roomClient.createRoom).not.toHaveBeenCalled()
    // A meeting the client has just created may need a moment to become visible
    expect(deps.findMeetingById).toHaveBeenCalledTimes(2)
  })

  it('refuses a finished meeting', async () => {
    const deps = setup({ _id: meetingId, status: MeetingStatus.Finished })
    const res = response()
    await handleMemberRoomToken({ body: {} } as unknown as Request, res, member, deps)
    expect(res.statusCode).toBe(403)
    expect(deps.createToken).not.toHaveBeenCalled()
  })

  it('refuses an account without a person in the workspace', async () => {
    const deps = setup({ _id: meetingId, status: MeetingStatus.Active }, false)
    const res = response()
    await handleMemberRoomToken({ body: {} } as unknown as Request, res, member, deps)
    expect(res.statusCode).toBe(403)
    expect(deps.createToken).not.toHaveBeenCalled()
  })

  it('creates the LiveKit room when it does not exist yet', async () => {
    const deps = setup({ _id: meetingId, status: MeetingStatus.Pending })
    ;(deps.roomClient.listRooms as jest.Mock).mockResolvedValue([])
    await handleMemberRoomToken({ body: {} } as unknown as Request, response(), member, deps)
    expect(deps.roomClient.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ name: `${workspace}_${meetingId}` })
    )
  })
})
