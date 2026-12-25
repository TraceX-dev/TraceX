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
  type Ref,
  type WorkspaceUuid
} from '@hcengineering/core'
import { MeetingStatus, type MeetingGuestInvite, type MeetingMinutes } from '@hcengineering/love'
import { setMetadata } from '@hcengineering/platform'
import serverToken, { generateToken } from '@hcengineering/server-token'
import type { Request, RequestHandler, Response } from 'express'
import { hashInviteSecret, parseInviteToken } from '../guest-invites'
import { getMemberRateLimitKey, registerMemberRoutes, type MemberRoutesDeps } from '../routes'
import type { WorkspaceClient } from '../workspaceClient'

jest.mock('../config', () => ({ __esModule: true, default: { Secret: 'secret', ApiKey: 'key', ApiSecret: 'lk' } }))
jest.mock('../workspaceClient', () => ({ WorkspaceClient: { create: jest.fn() } }))
jest.mock('../recordings', () => ({}))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const user = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid
const NOW = Date.UTC(2026, 11, 21, 10)

function response (): Response & { statusCode?: number } {
  const res: any = {}
  res.status = jest.fn((code: number) => {
    res.statusCode = code
    return res
  })
  res.send = jest.fn(() => res)
  res.setHeader = jest.fn(() => res)
  res.headersSent = false
  res.writableEnded = false
  return res
}

function setup (
  role: AccountRole,
  requestsPerMinute?: number
): { routes: Map<string, RequestHandler[]>, deps: MemberRoutesDeps } {
  const deps: MemberRoutesDeps = {
    ctx: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext,
    roomClient: { listRooms: jest.fn(async () => []), createRoom: jest.fn() },
    recordingProcessor: { startRecording: jest.fn(), stopRecording: jest.fn(async () => {}) },
    eventProducer: { send: jest.fn() },
    guestManager: { createGuestToken: jest.fn(async () => 'guest-link-token') },
    guestLobby: {
      admit: jest.fn(async () => ({ ok: true as const, value: { admitted: [] } })),
      deny: jest.fn(),
      mute: jest.fn(),
      remove: jest.fn(),
      inviteRevoked: jest.fn(async () => {})
    },
    getWorkspaceClient: jest.fn(),
    recordingEnabled: true,
    transcriptionEnabled: true,
    projectKey: 'test',
    agents: [],
    recordAudit: jest.fn(async () => {}),
    now: () => NOW,
    requestsPerMinute,
    getLoginInfo: jest.fn(async () => ({
      account: user,
      workspace,
      workspaceUrl: 'ws',
      endpoint: 'ws://transactor',
      token: 't',
      role
    }))
  }
  const routes = new Map<string, RequestHandler[]>()
  const app = {
    post: (path: string, ...handlers: RequestHandler[]) => {
      routes.set(path, handlers)
    }
  }
  registerMemberRoutes(app as any, deps)
  return { routes, deps }
}

async function call (
  handlers: RequestHandler[],
  token: string,
  body: Record<string, unknown> = { meetingId: 'meeting' }
): Promise<Response & { statusCode?: number }> {
  const req = { headers: { authorization: `Bearer ${token}` }, body } as unknown as Request
  const res = response()
  for (const handler of handlers) {
    let passed = false
    await (handler as any)(req, res, () => {
      passed = true
    })
    if (!passed) break
  }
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
  for (const action of Object.values(deps.guestLobby)) {
    expect(action).not.toHaveBeenCalled()
  }
  expect(deps.recordAudit).not.toHaveBeenCalled()
}

const paths = [
  '/getToken',
  '/guestToken',
  '/startRecord',
  '/stopRecord',
  '/transcription',
  '/language',
  '/guestInvite/create',
  '/guestInvite/revoke',
  '/guest/admit',
  '/guest/deny',
  '/guest/mute',
  '/guest/remove'
]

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
      const res = await call(routes.get(path) as RequestHandler[], makeToken())
      expect(res.statusCode).toBe(401)
      expectUntouched(deps)
    })
  })

  describe.each(paths.filter((it) => it !== '/getToken'))('%s', (path) => {
    it('refuses a workspace guest', async () => {
      const { routes, deps } = setup(AccountRole.Guest)
      const res = await call(routes.get(path) as RequestHandler[], generateToken(user, workspace))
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
    await call(routes.get('/getToken') as RequestHandler[], generateToken(user, workspace))
    // Authorized: the request went on to look for the meeting
    expect(deps.getWorkspaceClient).toHaveBeenCalledWith(workspace)
  }, 10000)

  it('limits the requests of one account and leaves other accounts alone', async () => {
    const { routes } = setup(AccountRole.User, 2)
    const handlers = routes.get('/guestToken') as RequestHandler[]
    const other = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as AccountUuid
    expect((await call(handlers, generateToken(user, workspace))).statusCode).toBe(200)
    expect((await call(handlers, generateToken(user, workspace))).statusCode).toBe(200)
    expect((await call(handlers, generateToken(user, workspace))).statusCode).toBe(429)
    expect((await call(handlers, generateToken(other, workspace))).statusCode).not.toBe(429)
  })

  it('puts a rate limit in front of every member endpoint', () => {
    const { routes } = setup(AccountRole.User)
    for (const path of paths) {
      expect(routes.get(path)).toHaveLength(2)
    }
  })

  it('lets a member issue a guest link', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const res = await call(routes.get('/guestToken') as RequestHandler[], generateToken(user, workspace))
    expect(res.statusCode).toBe(200)
    expect(deps.guestManager.createGuestToken).toHaveBeenCalledWith('meeting', expect.objectContaining({ workspace }))
  })
})

describe('getMemberRateLimitKey', () => {
  beforeAll(() => {
    setMetadata(serverToken.metadata.Secret, 'secret')
  })

  const headers = (token?: string): Pick<Request, 'headers'> => ({
    headers: token !== undefined ? { authorization: `Bearer ${token}` } : {}
  })

  it('keys a valid token by its account and workspace', () => {
    expect(getMemberRateLimitKey(headers(generateToken(user, workspace)))).toBe(`account:${user}:${workspace}`)
  })

  it('keys a token on behalf of another account by that account', () => {
    const issuer = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as AccountUuid
    const token = generateToken(issuer, workspace, undefined, undefined, { sub: user })
    expect(getMemberRateLimitKey(headers(token))).toBe(`account:${user}:${workspace}`)
  })

  it('puts requests without a valid token under shared keys', () => {
    expect(getMemberRateLimitKey(headers())).toBe('no-token')
    expect(getMemberRateLimitKey(headers(generateToken(user, workspace, undefined, 'other')))).toBe('invalid-token')
  })
})

describe('guest invites', () => {
  const meetingId = 'meeting' as Ref<MeetingMinutes>
  const inviteId = '0123456789abcdef01234567' as Ref<MeetingGuestInvite>

  beforeAll(() => {
    setMetadata(serverToken.metadata.Secret, 'secret')
  })

  function withWorkspace (
    deps: MemberRoutesDeps,
    meeting: Partial<MeetingMinutes> | undefined,
    invite?: Partial<MeetingGuestInvite>,
    activeInvites = 0
  ): Pick<WorkspaceClient, 'createGuestInvite' | 'revokeGuestInvite' | 'countActiveGuestInvites'> {
    const wsClient: Pick<
      WorkspaceClient,
      'findMeetingById' | 'createGuestInvite' | 'findGuestInvite' | 'revokeGuestInvite' | 'countActiveGuestInvites'
    > = {
      findMeetingById: jest.fn(async () => meeting as MeetingMinutes | undefined),
      countActiveGuestInvites: jest.fn(async () => activeInvites),
      createGuestInvite: jest.fn(async () => inviteId),
      findGuestInvite: jest.fn(async () => invite as MeetingGuestInvite | undefined),
      revokeGuestInvite: jest.fn(async () => {})
    }
    ;(deps.getWorkspaceClient as jest.Mock).mockResolvedValue(wsClient)
    return wsClient
  }

  it('creates an invite, keeps only the hash of its secret and returns the token once', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, { _id: meetingId, status: MeetingStatus.Active })
    const res = await call(routes.get('/guestInvite/create') as RequestHandler[], generateToken(user, workspace))

    const sent = (res.send as jest.Mock).mock.calls[0][0]
    const token = parseInviteToken(sent.token)
    expect(token).toEqual({ workspace, inviteId, secret: expect.any(String) })
    const stored = (wsClient.createGuestInvite as jest.Mock).mock.calls[0][1]
    expect(stored).toEqual({
      kind: 'shared',
      secretHash: hashInviteSecret(token?.secret ?? ''),
      expiresOn: sent.expiresOn,
      issuedBy: user
    })
    expect(JSON.stringify(stored)).not.toContain(token?.secret)
    expect(deps.recordAudit).toHaveBeenCalledWith(
      deps.ctx,
      expect.objectContaining({ event: 'meeting.guest.invite.create', actorAccountUuid: user, targetId: meetingId })
    )
  })

  it('refuses a new invite when the meeting has the most active invites', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, { _id: meetingId, status: MeetingStatus.Active }, undefined, 20)
    const res = await call(routes.get('/guestInvite/create') as RequestHandler[], generateToken(user, workspace))
    expect(res.statusCode).toBe(409)
    expect(wsClient.countActiveGuestInvites).toHaveBeenCalledWith(meetingId, NOW)
    expect(wsClient.createGuestInvite).not.toHaveBeenCalled()
    expect(deps.recordAudit).not.toHaveBeenCalled()
  })

  it.each([
    ['a finished meeting', { _id: meetingId, status: MeetingStatus.Finished }],
    ['an unknown meeting', undefined]
  ])('refuses to create an invite for %s', async (_name, meeting) => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, meeting)
    const res = await call(routes.get('/guestInvite/create') as RequestHandler[], generateToken(user, workspace))
    expect(res.statusCode).toBe(404)
    expect(res.send).toHaveBeenCalledWith({ error: 'meeting-not-available' })
    expect(wsClient.createGuestInvite).not.toHaveBeenCalled()
    expect(deps.recordAudit).not.toHaveBeenCalled()
  })

  it('revokes an invite of the meeting once', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, undefined, { _id: inviteId, attachedTo: meetingId })
    const handler = routes.get('/guestInvite/revoke') as RequestHandler[]
    const res = await call(handler, generateToken(user, workspace), { meetingId, inviteId })
    expect(res.statusCode).toBeUndefined()
    expect(wsClient.revokeGuestInvite).toHaveBeenCalledWith(expect.objectContaining({ _id: inviteId }), user, NOW)
    expect(deps.recordAudit).toHaveBeenCalledWith(
      deps.ctx,
      expect.objectContaining({ event: 'meeting.guest.invite.revoke', inviteId })
    )
  })

  it('admits everybody only when it is asked to', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const handlers = routes.get('/guest/admit') as RequestHandler[]
    expect((await call(handlers, generateToken(user, workspace), { meetingId })).statusCode).toBe(400)
    expect(deps.guestLobby.admit).not.toHaveBeenCalled()
    await call(handlers, generateToken(user, workspace), { meetingId, all: true })
    expect(deps.guestLobby.admit).toHaveBeenCalledWith({ workspace, meetingId, account: user }, undefined)
  })

  it('does not revoke an invite again', async () => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, undefined, { _id: inviteId, attachedTo: meetingId, revokedOn: NOW - 1 })
    const res = await call(routes.get('/guestInvite/revoke') as RequestHandler[], generateToken(user, workspace), {
      meetingId,
      inviteId
    })
    expect(res.statusCode).toBeUndefined()
    expect(wsClient.revokeGuestInvite).not.toHaveBeenCalled()
    expect(deps.recordAudit).not.toHaveBeenCalled()
  })

  it.each([
    ['an invite of another meeting', { _id: inviteId, attachedTo: 'other' as Ref<MeetingMinutes> }, 404],
    ['an unknown invite', undefined, 404]
  ])('refuses to revoke %s', async (_name, invite, status) => {
    const { routes, deps } = setup(AccountRole.User)
    const wsClient = withWorkspace(deps, undefined, invite)
    const res = await call(routes.get('/guestInvite/revoke') as RequestHandler[], generateToken(user, workspace), {
      meetingId,
      inviteId
    })
    expect(res.statusCode).toBe(status)
    expect(wsClient.revokeGuestInvite).not.toHaveBeenCalled()
  })

  it('needs the invite to revoke', async () => {
    const { routes, deps } = setup(AccountRole.User)
    withWorkspace(deps, undefined)
    const res = await call(routes.get('/guestInvite/revoke') as RequestHandler[], generateToken(user, workspace))
    expect(res.statusCode).toBe(400)
  })
})
