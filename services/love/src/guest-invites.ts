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

import type { Ref, Timestamp, WorkspaceUuid } from '@hcengineering/core'
import { MeetingStatus, type MeetingGuestInvite, type MeetingMinutes } from '@hcengineering/love'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'

/** The parts of a guest invite token: `<workspace>.<invite id>.<secret>`. */
export interface InviteToken {
  workspace: WorkspaceUuid
  inviteId: Ref<MeetingGuestInvite>
  secret: string
}

/** An invite stays valid this long after the scheduled start of its meeting. */
export const INVITE_TTL_AFTER_START_MS = 24 * 60 * 60 * 1000

/** And not less than this long after it is issued, so that a moved calendar event keeps a working link. */
export const INVITE_MIN_TTL_MS = 30 * 24 * 60 * 60 * 1000

const TOKEN_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{24})\.([A-Za-z0-9_-]{43})$/

/** A new random invite secret: 256 bits, base64url. */
export function createInviteSecret (): string {
  return randomBytes(32).toString('base64url')
}

/** The hash of an invite secret, as stored in the invite. */
export function hashInviteSecret (secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

export function formatInviteToken (token: InviteToken): string {
  return `${token.workspace}.${token.inviteId}.${token.secret}`
}

/** Parse an invite token strictly; anything else is undefined. */
export function parseInviteToken (value: unknown): InviteToken | undefined {
  if (typeof value !== 'string') return undefined
  const match = TOKEN_PATTERN.exec(value)
  if (match === null) return undefined
  return {
    workspace: match[1] as WorkspaceUuid,
    inviteId: match[2] as Ref<MeetingGuestInvite>,
    secret: match[3]
  }
}

export function getInviteExpiration (meeting: Pick<MeetingMinutes, 'meetingScheduledDate'>, now: Timestamp): Timestamp {
  return Math.max(now + INVITE_MIN_TTL_MS, (meeting.meetingScheduledDate ?? 0) + INVITE_TTL_AFTER_START_MS)
}

/**
 * Whether a guest may use the invite now: its secret matches, it is neither revoked nor expired,
 * and its meeting exists and has not finished.
 */
export function isInviteUsable (
  invite: Pick<MeetingGuestInvite, 'secretHash' | 'expiresOn' | 'revokedOn'> | undefined,
  meeting: Pick<MeetingMinutes, 'status'> | undefined,
  secret: string,
  now: Timestamp
): boolean {
  if (invite === undefined || meeting === undefined) return false
  const expected = Buffer.from(invite.secretHash, 'hex')
  const actual = Buffer.from(hashInviteSecret(secret), 'hex')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false
  if (invite.revokedOn !== undefined) return false
  if (invite.expiresOn <= now) return false
  return meeting.status !== MeetingStatus.Finished
}
