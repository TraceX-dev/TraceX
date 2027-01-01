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

import type { MeasureContext, Timestamp, WorkspaceUuid } from '@hcengineering/core'
import { MeetingStatus } from '@hcengineering/love'
import type { Express, Request, Response } from 'express'
import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit'
import { isInviteUsable, parseInviteToken } from './guest-invites'
import {
  GUEST_CONSENT_VERSION,
  normalizeGuestName,
  parseGuestSession,
  type GuestLobby,
  type GuestSession
} from './guest-lobby'
import { sendLobbyResult } from './guest-responses'
import type { RateLimiter } from './rateLimit'
import { hashSecret, matchesSecretHash } from './secret-token'
import type { WorkspaceClient } from './workspaceClient'

/** What a guest sees before asking to join: no meeting title and no participants. */
export interface GuestMeetingInfo {
  organization: string
  meetingStatus: 'scheduled' | 'active'
  scheduledOn?: Timestamp
  now: Timestamp
  consentVersion: string
}

export interface GuestRoutesDeps {
  ctx: MeasureContext
  getWorkspaceClient: (
    workspace: WorkspaceUuid
  ) => Promise<Pick<WorkspaceClient, 'findGuestInvite' | 'findMeetingById'>>
  getWorkspaceName: (workspace: WorkspaceUuid) => Promise<string>
  openLimiter: RateLimiter
  requestLimiter: RateLimiter
  sessionLimiter: RateLimiter
  guestLobby: Pick<GuestLobby, 'request' | 'getState' | 'cancel'>
  livekitUrl: string
  requestsPerMinutePerAddress?: number
  statusHoldMs?: number
  now?: () => Timestamp
}

export const GUEST_REQUESTS_PER_MINUTE_PER_ADDRESS = 120

/** People behind one address wait in one lobby, and the page of each asks for the status all the time. */
export const GUEST_STATUS_REQUESTS_PER_MINUTE_PER_ADDRESS = 600

/** How long a status request is held while there is no decision. */
export const GUEST_STATUS_HOLD_MS = 25 * 1000

const USER_AGENT_MAX_LENGTH = 256

export const WORKSPACE_NAME_TTL_MS = 5 * 60 * 1000

const WORKSPACE_NAME_CACHE_SIZE = 1000

/** Keep workspace names for a few minutes: every guest waiting for a meeting asks for one again and again. */
export function cacheWorkspaceNames (
  load: (workspace: WorkspaceUuid) => Promise<string>,
  now: () => Timestamp = Date.now
): (workspace: WorkspaceUuid) => Promise<string> {
  const cache = new Map<WorkspaceUuid, { name: string, until: Timestamp }>()
  return async (workspace) => {
    const time = now()
    const cached = cache.get(workspace)
    if (cached !== undefined && cached.until > time) return cached.name
    const name = await load(workspace)
    if (cache.size >= WORKSPACE_NAME_CACHE_SIZE) cache.clear()
    cache.set(workspace, { name, until: time + WORKSPACE_NAME_TTL_MS })
    return name
  }
}

function refuseInvite (res: Response): void {
  res.status(404).send({ error: 'invalid-invite' })
}

function limitByAddress (limit: number): RateLimitRequestHandler {
  return rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests' }
  })
}

function refuseTooMany (res: Response): void {
  res.status(429).send({ error: 'Too many requests' })
}

/** Endpoints for people without an account, authorized by a guest invite token. */
export function registerGuestRoutes (app: Pick<Express, 'post'>, deps: GuestRoutesDeps): void {
  const { ctx } = deps
  const now = deps.now ?? Date.now
  const addressLimiter = limitByAddress(deps.requestsPerMinutePerAddress ?? GUEST_REQUESTS_PER_MINUTE_PER_ADDRESS)
  const statusLimiter = limitByAddress(GUEST_STATUS_REQUESTS_PER_MINUTE_PER_ADDRESS)

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors
  app.post('/guest/open', addressLimiter, async (req, res) => {
    const token = parseInviteToken(req.body?.invite)
    if (token === undefined) {
      refuseInvite(res)
      return
    }

    try {
      let wsClient: Pick<WorkspaceClient, 'findGuestInvite' | 'findMeetingById'>
      try {
        wsClient = await deps.getWorkspaceClient(token.workspace)
      } catch {
        refuseInvite(res)
        return
      }
      const invite = await wsClient.findGuestInvite(token.inviteId)
      const meeting = invite !== undefined ? await wsClient.findMeetingById(invite.attachedTo) : undefined
      const time = now()
      if (meeting === undefined || !isInviteUsable(invite, meeting, token.secret, time)) {
        refuseInvite(res)
        return
      }
      if (!deps.openLimiter.take(token.inviteId)) {
        refuseTooMany(res)
        return
      }

      const info: GuestMeetingInfo = {
        organization: await deps.getWorkspaceName(token.workspace),
        meetingStatus: meeting.status === MeetingStatus.Active ? 'active' : 'scheduled',
        scheduledOn: meeting.meetingScheduledDate,
        now: time,
        consentVersion: GUEST_CONSENT_VERSION
      }
      res.send(info)
    } catch (err: any) {
      ctx.error('Failed to open a guest invite', { workspace: token.workspace, error: err?.message ?? String(err) })
      res.status(500).send()
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors
  app.post('/guest/request', addressLimiter, async (req, res) => {
    const invite = parseInviteToken(req.body?.invite)
    if (invite === undefined) {
      refuseInvite(res)
      return
    }
    const name = normalizeGuestName(req.body?.name)
    if (name === undefined) {
      res.status(400).send({ error: 'invalid-name' })
      return
    }
    if (req.body?.consentVersion !== GUEST_CONSENT_VERSION) {
      res.status(400).send({ error: 'consent-required' })
      return
    }

    await handle(res, 'request', async () => {
      const wsClient = await openWorkspace(invite.workspace)
      const found = await wsClient?.findGuestInvite(invite.inviteId)
      if (found === undefined || !matchesSecretHash(invite.secret, found.secretHash)) {
        refuseInvite(res)
        return
      }
      if (!deps.requestLimiter.take(invite.inviteId)) {
        refuseTooMany(res)
        return
      }
      const result = await deps.guestLobby.request(invite, {
        name,
        consentVersion: GUEST_CONSENT_VERSION,
        previous: parseGuestSession(req.body?.session),
        ipAddress: req.ip,
        userAgent: readUserAgent(req)
      })
      sendLobbyResult(res, result)
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors
  app.post('/guest/status', statusLimiter, async (req, res) => {
    await withSession(req, res, 'status', async (session) => {
      const hold = req.body?.wait === true ? (deps.statusHoldMs ?? GUEST_STATUS_HOLD_MS) : 0
      const result = await deps.guestLobby.getState(session, hold, () => res.destroyed)
      if (result.ok && result.value.token !== undefined) {
        res.send({ ...result.value, wsUrl: deps.livekitUrl })
        return
      }
      sendLobbyResult(res, result)
    })
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors
  app.post('/guest/cancel', addressLimiter, async (req, res) => {
    await withSession(req, res, 'cancel', async (session) => {
      sendLobbyResult(res, await deps.guestLobby.cancel(session))
    })
  })

  async function handle (res: Response, action: string, run: () => Promise<void>): Promise<void> {
    try {
      await run()
    } catch (err: any) {
      ctx.error('Failed to serve a guest', { action, error: err?.message ?? String(err) })
      res.status(500).send()
    }
  }

  async function openWorkspace (
    workspace: WorkspaceUuid
  ): Promise<Awaited<ReturnType<GuestRoutesDeps['getWorkspaceClient']>> | undefined> {
    try {
      return await deps.getWorkspaceClient(workspace)
    } catch {
      return undefined
    }
  }

  async function withSession (
    req: Request,
    res: Response,
    action: string,
    run: (session: GuestSession) => Promise<void>
  ): Promise<void> {
    const session = parseGuestSession(req.body?.session)
    if (session === undefined || (await openWorkspace(session.workspace)) === undefined) {
      res.status(401).send({ error: 'invalid-session' })
      return
    }
    await handle(res, action, async () => {
      if (!deps.sessionLimiter.take(hashSecret(session.secret))) {
        refuseTooMany(res)
        return
      }
      await run(session)
    })
  }
}

function readUserAgent (req: Request): string | undefined {
  return req.headers['user-agent']?.slice(0, USER_AGENT_MAX_LENGTH)
}
