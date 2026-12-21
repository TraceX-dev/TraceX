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
import {
  AccountRole,
  docGuestAccountUuid,
  readOnlyGuestAccountUuid,
  type AccountUuid,
  type MeasureContext,
  type WorkspaceUuid
} from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import serverToken, { generateToken } from '@hcengineering/server-token'
import type { Request, RequestHandler, Response } from 'express'
import { registerMemberRoutes, type MemberRoutesDeps } from '../routes'

jest.mock('../config', () => ({ __esModule: true, default: { Secret: 'secret', ApiKey: 'key', ApiSecret: 'lk' } }))
jest.mock('../workspaceClient', () => ({ WorkspaceClient: { create: jest.fn() } }))
jest.mock('../recordings', () => ({}))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const user = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid

function response (): Response & { statusCode?: number } {
  const res: any = {}
  res.status = jest.fn((code: number) => {
    res.statusCode = code
    return res
  })
  res.send = jest.fn(() => res)
  return res
}

function setup (role: AccountRole): { routes: Map<string, RequestHandler>, deps: MemberRoutesDeps } {
  const deps: MemberRoutesDeps = {
    ctx: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext,
    roomClient: { listRooms: jest.fn(async () => []), createRoom: jest.fn() },
    recordingProcessor: { startRecording: jest.fn(), stopRecording: jest.fn(async () => {}) },
    eventProducer: { send: jest.fn() },
    guestManager: { createGuestToken: jest.fn(async () => 'guest-link-token') },
    getWorkspaceClient: jest.fn(),
    recordingEnabled: true,
    transcriptionEnabled: true,
    projectKey: 'test',
    agents: [],
    getLoginInfo: jest.fn(async () => ({
      account: user,
      workspace,
      workspaceUrl: 'ws',
      endpoint: 'ws://transactor',
      token: 't',
      role
    }))
  }
  const routes = new Map<string, RequestHandler>()
  const app = {
    post: (path: string, handler: RequestHandler) => {
      routes.set(path, handler)
    }
  }
  registerMemberRoutes(app as any, deps)
  return { routes, deps }
}

async function call (handler: RequestHandler, token: string): Promise<Response & { statusCode?: number }> {
  const req = { headers: { authorization: `Bearer ${token}` }, body: { meetingId: 'meeting' } } as unknown as Request
  const res = response()
  await (handler as any)(req, res, jest.fn())
  return res
}

function expectUntouched (deps: MemberRoutesDeps): void {
  expect(deps.getWorkspaceClient).not.toHaveBeenCalled()
  expect(deps.roomClient.createRoom).not.toHaveBeenCalled()
  expect(deps.roomClient.listRooms).not.toHaveBeenCalled()
  expect(deps.recordingProcessor.startRecording).not.toHaveBeenCalled()
  expect(deps.recordingProcessor.stopRecording).not.toHaveBeenCalled()
  expect(deps.eventProducer.send).not.toHaveBeenCalled()
  expect(deps.guestManager.createGuestToken).not.toHaveBeenCalled()
}

const paths = ['/getToken', '/guestToken', '/startRecord', '/stopRecord', '/transcription', '/language']

describe('member routes', () => {
  beforeAll(() => {
    setMetadata(serverToken.metadata.Secret, 'secret')
    setMetadata(serverToken.metadata.Service, 'love')
  })

  it('registers the known member endpoints', () => {
    // A new member endpoint must be added to `paths` so that the refusals below cover it
    expect([...setup(AccountRole.User).routes.keys()].sort()).toEqual([...paths].sort())
  })

  describe.each(paths)('%s', (path) => {
    it.each([
      [
        'the token of a guest meeting link',
        () => generateToken(readOnlyGuestAccountUuid, workspace, { meetingId: 'meeting', workspaceUrl: 'ws' })
      ],
      ['the shared read-only guest', () => generateToken(readOnlyGuestAccountUuid, workspace)],
      ['the document guest', () => generateToken(docGuestAccountUuid, workspace)],
      ['a token signed with another secret', () => generateToken(user, workspace, undefined, 'other')]
    ])('refuses %s', async (_name, makeToken) => {
      const { routes, deps } = setup(AccountRole.Owner)
      const res = await call(routes.get(path) as RequestHandler, makeToken())
      expect(res.statusCode).toBe(401)
      expectUntouched(deps)
    })
  })

  describe.each(paths.filter((it) => it !== '/getToken'))('%s', (path) => {
    it('refuses a workspace guest', async () => {
      const { routes, deps } = setup(AccountRole.Guest)
      const res = await call(routes.get(path) as RequestHandler, generateToken(user, workspace))
      expect(res.statusCode).toBe(403)
      expectUntouched(deps)
    })
  })

  it('lets a workspace guest ask for a room token', async () => {
    const { routes, deps } = setup(AccountRole.Guest)
    ;(deps.getWorkspaceClient as jest.Mock).mockResolvedValue({
      findMeetingById: async () => undefined,
      findPersonByUuid: async () => undefined
    })
    await call(routes.get('/getToken') as RequestHandler, generateToken(user, workspace))
    // Authorized: the request went on to look for the meeting
    expect(deps.getWorkspaceClient).toHaveBeenCalledWith(workspace)
  }, 10000)

  it('lets a member issue a guest link', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const res = await call(routes.get('/guestToken') as RequestHandler, generateToken(user, workspace))
    expect(res.statusCode).toBe(200)
    expect(deps.guestManager.createGuestToken).toHaveBeenCalledWith('meeting', expect.objectContaining({ workspace }))
  })
})
