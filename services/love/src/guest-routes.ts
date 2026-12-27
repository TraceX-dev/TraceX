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
import type { Express, Response } from 'express'
import rateLimit from 'express-rate-limit'
import { isInviteUsable, parseInviteToken } from './guest-invites'
import type { RateLimiter } from './rateLimit'
import type { WorkspaceClient } from './workspaceClient'

/** What a guest sees before asking to join: no meeting title and no participants. */
export interface GuestMeetingInfo {
  organization: string
  meetingStatus: 'scheduled' | 'active'
  scheduledOn?: Timestamp
  now: Timestamp
}

export interface GuestRoutesDeps {
  ctx: MeasureContext
  getWorkspaceClient: (
    workspace: WorkspaceUuid
  ) => Promise<Pick<WorkspaceClient, 'findGuestInvite' | 'findMeetingById'>>
  getWorkspaceName: (workspace: WorkspaceUuid) => Promise<string>
  openLimiter: RateLimiter
  requestsPerMinutePerAddress?: number
  now?: () => Timestamp
}

export const GUEST_REQUESTS_PER_MINUTE_PER_ADDRESS = 120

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

/** Endpoints for people without an account, authorized by a guest invite token. */
export function registerGuestRoutes (app: Pick<Express, 'post'>, deps: GuestRoutesDeps): void {
  const { ctx } = deps
  const now = deps.now ?? Date.now
  const addressLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: deps.requestsPerMinutePerAddress ?? GUEST_REQUESTS_PER_MINUTE_PER_ADDRESS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests' }
  })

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
        res.status(429).send({ error: 'Too many requests' })
        return
      }

      const info: GuestMeetingInfo = {
        organization: await deps.getWorkspaceName(token.workspace),
        meetingStatus: meeting.status === MeetingStatus.Scheduled ? 'scheduled' : 'active',
        scheduledOn: meeting.meetingScheduledDate,
        now: time
      }
      res.send(info)
    } catch (err: any) {
      ctx.error('Failed to open a guest invite', { workspace: token.workspace, error: err?.message ?? String(err) })
      res.status(500).send()
    }
  })
}
