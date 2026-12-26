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
import { readOnlyGuestAccountUuid, type WorkspaceUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import serverToken, { decodeToken, generateToken } from '@hcengineering/server-token'
import type { Request, Response } from 'express'
import { getGuestLinkExpiration, GUEST_LINK_MIN_TTL_MS, GUEST_LINK_TTL_MS } from '../guests'
import { limitByGuestToken, RateLimiter } from '../rateLimit'

jest.mock('../config', () => ({ __esModule: true, default: { Secret: 'secret' } }))
jest.mock('../workspaceClient', () => ({ WorkspaceClient: { create: jest.fn() } }))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const hour = 60 * 60 * 1000

describe('guest link expiration', () => {
  const now = Date.UTC(2026, 11, 21, 10)
  const day = 24 * hour

  it('lives for the minimal time when the meeting has no schedule', () => {
    expect(getGuestLinkExpiration({}, now)).toBe(Math.floor((now + GUEST_LINK_MIN_TTL_MS) / 1000))
  })

  it('lives for the minimal time when the meeting is scheduled soon, to outlive a reschedule', () => {
    expect(getGuestLinkExpiration({ meetingScheduledDate: now + 7 * day }, now)).toBe(
      Math.floor((now + GUEST_LINK_MIN_TTL_MS) / 1000)
    )
  })

  it('expires a day after the scheduled start of a meeting planned far ahead', () => {
    const start = now + 90 * day
    expect(getGuestLinkExpiration({ meetingScheduledDate: start }, now)).toBe(
      Math.floor((start + GUEST_LINK_TTL_MS) / 1000)
    )
  })

  it('makes an expired link fail verification', () => {
    setMetadata(serverToken.metadata.Secret, 'secret')
    const expired = generateToken(readOnlyGuestAccountUuid, workspace, { meetingId: 'meeting' }, 'secret', {
      exp: Math.floor(Date.now() / 1000) - 1
    })
    expect(() => decodeToken(expired, true, 'secret')).toThrow()
  })
})

describe('RateLimiter', () => {
  it('allows the limit within a window and refuses the rest', () => {
    let now = 0
    const limiter = new RateLimiter(2, 1000, () => now)
    expect(limiter.take('a')).toBe(true)
    expect(limiter.take('a')).toBe(true)
    expect(limiter.take('a')).toBe(false)
    // Keys are counted separately
    expect(limiter.take('b')).toBe(true)
    now = 1000
    expect(limiter.take('a')).toBe(true)
  })
})

describe('limitByGuestToken', () => {
  // The limiter works asynchronously, though it is typed as a plain handler: wait until it either
  // passes the request on or answers it.
  async function run (middleware: ReturnType<typeof limitByGuestToken>, token: unknown): Promise<number | undefined> {
    return await new Promise<number | undefined>((resolve) => {
      let statusCode: number | undefined
      const res: Partial<Response> = { headersSent: false, writableEnded: false }
      res.setHeader = jest.fn(() => res as Response)
      res.send = jest.fn(() => {
        resolve(statusCode)
        return res as Response
      })
      res.status = jest.fn((code: number) => {
        statusCode = code
        return res as Response
      })
      const req: Partial<Request> = { body: { token }, headers: {} }
      middleware(req as Request, res as Response, () => {
        resolve(undefined)
      })
    })
  }

  it('refuses a valid link over its limit and counts links separately', async () => {
    const middleware = limitByGuestToken(1, 1000, () => true)
    expect(await run(middleware, 'link')).toBeUndefined()
    expect(await run(middleware, 'link')).toBe(429)
    expect(await run(middleware, 'another-link')).toBeUndefined()
  })

  it('does not count forged tokens and leaves them to the handler', async () => {
    const middleware = limitByGuestToken(1, 1000, () => false)
    expect(await run(middleware, 'forged-1')).toBeUndefined()
    expect(await run(middleware, 'forged-1')).toBeUndefined()
    expect(await run(middleware, undefined)).toBeUndefined()
  })
})
