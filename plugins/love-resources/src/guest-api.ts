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

import { concatLink, type Timestamp } from '@hcengineering/core'
import type { MeetingGuest } from '@hcengineering/love'

/** What the love service tells about a meeting before a guest asks to join. */
export interface GuestMeetingInfo {
  organization: string
  meetingStatus: 'scheduled' | 'active'
  scheduledOn?: Timestamp
  now: Timestamp
  consentVersion: string
}

export interface GuestState {
  status: MeetingGuest['status']
  token?: string
  wsUrl?: string
}

export interface GuestJoinRequest {
  invite: string
  name: string
  consentVersion: string
  session?: string
}

/** The part of the love service that is open to people without an account. */
export interface GuestApi {
  open: (invite: string) => Promise<GuestMeetingInfo>
  request: (request: GuestJoinRequest) => Promise<{ session: string }>
  status: (session: string, wait: boolean, signal?: AbortSignal) => Promise<GuestState>
  cancel: (session: string) => Promise<void>
}

/** A refusal of the love service; `code` tells the reason when the service gives one. */
export class GuestApiError extends Error {
  constructor (
    readonly status: number,
    readonly code?: string
  ) {
    super(`Love service refused: ${status} ${code ?? ''}`)
  }
}

export function createGuestApi (endpoint: string, send: typeof fetch = fetch): GuestApi {
  async function post (path: string, body: object, signal?: AbortSignal): Promise<any> {
    if (endpoint === '') throw new Error('Love service endpoint not found')
    const response = await send(concatLink(endpoint, path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify(body),
      signal
    })
    const answer = await response.json().catch(() => undefined)
    if (!response.ok) throw new GuestApiError(response.status, answer?.error)
    return answer
  }

  return {
    open: async (invite) => await post('/guest/open', { invite }),
    request: async (request) => await post('/guest/request', request),
    status: async (session, wait, signal) => await post('/guest/status', { session, wait }, signal),
    cancel: async (session) => {
      await post('/guest/cancel', { session })
    }
  }
}
