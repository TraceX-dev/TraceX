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
import type { MeasureContext, Ref, WorkspaceUuid } from '@hcengineering/core'
import { MeetingStatus, type MeetingGuestInvite, type MeetingMinutes } from '@hcengineering/love'
import type { Express, Request, Response } from 'express'
import { createInviteSecret, formatInviteToken, hashInviteSecret } from '../guest-invites'
import { cacheWorkspaceNames, registerGuestRoutes, WORKSPACE_NAME_TTL_MS, type GuestRoutesDeps } from '../guest-routes'
import { RateLimiter } from '../rateLimit'

jest.mock('../config', () => ({ __esModule: true, default: {} }))
jest.mock('../workspaceClient', () => ({ WorkspaceClient: { create: jest.fn() } }))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const inviteId = '0123456789abcdef01234567' as Ref<MeetingGuestInvite>
const meetingId = 'meeting' as Ref<MeetingMinutes>
const now = Date.UTC(2026, 11, 21, 10)
const secret = createInviteSecret()
const validToken = formatInviteToken({ workspace, inviteId, secret })

type Handler = (req: Request, res: Response, next: () => void) => unknown

interface Recorded {
  statusCode?: number
  body?: unknown
}

function response (recorded: Recorded): Response {
  const res: Partial<Response> = {}
  res.status = jest.fn((code: number) => {
    recorded.statusCode = code
    return res as Response
  })
  res.send = jest.fn((body?: unknown) => {
    recorded.body = body
    return res as Response
  })
  res.setHeader = jest.fn(() => res as Response)
  const state: Partial<Response> = { headersSent: false, writableEnded: false }
  Object.assign(res, state)
  return res as Response
}

interface Setup {
  invite?: Partial<MeetingGuestInvite>
  meeting?: Partial<MeetingMinutes>
  noWorkspace?: boolean
  limit?: number
  addressLimit?: number
}

function setup (options: Setup): Handler[] {
  const invite: Partial<MeetingGuestInvite> | undefined =
    'invite' in options
      ? options.invite
      : { _id: inviteId, attachedTo: meetingId, secretHash: hashInviteSecret(secret), expiresOn: now + 1000 }
  const meeting: Partial<MeetingMinutes> | undefined =
    'meeting' in options
      ? options.meeting
      : { _id: meetingId, status: MeetingStatus.Active, title: 'Supplier audit', meetingScheduledDate: now - 1000 }
  const ctx: Partial<MeasureContext> = { error: jest.fn() }
  const deps: GuestRoutesDeps = {
    ctx: ctx as MeasureContext,
    getWorkspaceClient: async () => {
      opened.count++
      if (options.noWorkspace === true) throw new Error('Failed to get workspace client')
      return {
        findGuestInvite: async (id) => (id === invite?._id ? (invite as MeetingGuestInvite) : undefined),
        findMeetingById: async (id) => (id === meeting?._id ? (meeting as MeetingMinutes) : undefined)
      }
    },
    getWorkspaceName: async () => 'Medica Devices GmbH',
    openLimiter: new RateLimiter(options.limit ?? 100, 60 * 1000, () => now),
    requestLimiter: new RateLimiter(100, 60 * 1000, () => now),
    sessionLimiter: new RateLimiter(100, 60 * 1000, () => now),
    guestLobby: { request: jest.fn(), getState: jest.fn(), cancel: jest.fn() },
    livekitUrl: 'wss://livekit.test',
    requestsPerMinutePerAddress: options.addressLimit,
    now: () => now
  }
  const routes = new Map<string, Handler[]>()
  const post = jest.fn((path: string, ...handlers: Handler[]) => {
    routes.set(path, handlers)
  })
  const app: Pick<Express, 'post'> = { post: post as unknown as Express['post'] }
  registerGuestRoutes(app, deps)
  return routes.get('/guest/open') as Handler[]
}

const opened = { count: 0 }

async function open (handlers: Handler[], invite: unknown, ip = '203.0.113.7'): Promise<Recorded> {
  const recorded: Recorded = {}
  const expressApp: Partial<Express> = { get: (() => false) as unknown as Express['get'] }
  const req: Partial<Request> = { body: { invite }, ip, headers: {}, app: expressApp as Express }
  const res = response(recorded)
  for (const handler of handlers) {
    let passed = false
    await handler(req as Request, res, () => {
      passed = true
    })
    if (!passed) break
  }
  return recorded
}

describe('/guest/open', () => {
  it('tells the organization and the meeting state, and nothing about the meeting itself', async () => {
    const recorded = await open(setup({}), validToken)
    expect(recorded.statusCode).toBeUndefined()
    expect(recorded.body).toEqual({
      organization: 'Medica Devices GmbH',
      meetingStatus: 'active',
      scheduledOn: now - 1000,
      now,
      consentVersion: '1'
    })
    expect(JSON.stringify(recorded.body)).not.toContain('Supplier audit')
  })

  it('tells a guest of a scheduled meeting to wait', async () => {
    const recorded = await open(
      setup({ meeting: { _id: meetingId, status: MeetingStatus.Scheduled, meetingScheduledDate: now + 5000 } }),
      validToken
    )
    expect(recorded.body).toMatchObject({ meetingStatus: 'scheduled', scheduledOn: now + 5000 })
  })

  const invalid: Array<[string, Setup, unknown]> = [
    ['a malformed token', {}, 'not-a-token'],
    ['a token of an unknown workspace', { noWorkspace: true }, validToken],
    ['an unknown invite', { invite: undefined }, validToken],
    ['another secret', {}, formatInviteToken({ workspace, inviteId, secret: createInviteSecret() })],
    [
      'a revoked invite',
      {
        invite: {
          _id: inviteId,
          attachedTo: meetingId,
          secretHash: hashInviteSecret(secret),
          expiresOn: now + 1000,
          revokedOn: now - 1
        }
      },
      validToken
    ],
    [
      'an expired invite',
      { invite: { _id: inviteId, attachedTo: meetingId, secretHash: hashInviteSecret(secret), expiresOn: now } },
      validToken
    ],
    ['a finished meeting', { meeting: { _id: meetingId, status: MeetingStatus.Finished } }, validToken],
    ['a missing meeting', { meeting: undefined }, validToken]
  ]

  it.each(invalid)('answers %s the same way', async (_name, options, token) => {
    const recorded = await open(setup(options), token)
    expect(recorded.statusCode).toBe(404)
    expect(recorded.body).toEqual({ error: 'invalid-invite' })
  })

  it('limits requests per invite', async () => {
    const handler = setup({ limit: 1 })
    expect((await open(handler, validToken)).statusCode).toBeUndefined()
    expect((await open(handler, validToken)).statusCode).toBe(429)
  })

  it('does not let wrong secrets use up the limit of an invite', async () => {
    const handler = setup({ limit: 1 })
    const forged = formatInviteToken({ workspace, inviteId, secret: createInviteSecret() })
    for (let i = 0; i < 5; i++) {
      expect((await open(handler, forged)).statusCode).toBe(404)
    }
    expect((await open(handler, validToken)).statusCode).toBeUndefined()
  })

  it('limits requests per address before reading the token or opening a workspace', async () => {
    const handler = setup({ addressLimit: 2 })
    const otherToken = (n: number): string =>
      formatInviteToken({ workspace, inviteId: `0123456789abcdef0123456${n}` as typeof inviteId, secret })
    opened.count = 0
    expect((await open(handler, otherToken(1))).statusCode).toBe(404)
    expect((await open(handler, otherToken(2))).statusCode).toBe(404)
    expect((await open(handler, otherToken(3))).statusCode).toBe(429)
    expect(opened.count).toBe(2)
    expect((await open(handler, validToken, '198.51.100.4')).statusCode).toBeUndefined()
  })
})

describe('cacheWorkspaceNames', () => {
  it('asks for a name once within its lifetime and again after it', async () => {
    let time = now
    const load = jest.fn(async (ws: WorkspaceUuid) => `name of ${ws}`)
    const getName = cacheWorkspaceNames(load, () => time)
    expect(await getName(workspace)).toBe(`name of ${workspace}`)
    expect(await getName(workspace)).toBe(`name of ${workspace}`)
    expect(load).toHaveBeenCalledTimes(1)
    time += WORKSPACE_NAME_TTL_MS
    await getName(workspace)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failed lookup', async () => {
    const load = jest.fn(async (): Promise<string> => {
      throw new Error('account service unavailable')
    })
    const getName = cacheWorkspaceNames(load, () => now)
    await expect(getName(workspace)).rejects.toThrow()
    await expect(getName(workspace)).rejects.toThrow()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
