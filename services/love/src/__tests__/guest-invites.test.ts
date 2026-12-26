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
import type { Ref, WorkspaceUuid } from '@hcengineering/core'
import { MeetingStatus, type MeetingGuestInvite } from '@hcengineering/love'
import {
  createInviteSecret,
  formatInviteToken,
  getInviteExpiration,
  hashInviteSecret,
  INVITE_MIN_TTL_MS,
  INVITE_TTL_AFTER_START_MS,
  isInviteUsable,
  parseInviteToken,
  type InviteToken
} from '../guest-invites'

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const inviteId = '0123456789abcdef01234567' as Ref<MeetingGuestInvite>
const now = Date.UTC(2026, 11, 21, 10)
const day = 24 * 60 * 60 * 1000

describe('invite token', () => {
  it('round-trips through its text form', () => {
    const token: InviteToken = { workspace, inviteId, secret: createInviteSecret() }
    expect(parseInviteToken(formatInviteToken(token))).toEqual(token)
  })

  it('makes a different 256-bit secret each time', () => {
    const secret = createInviteSecret()
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32)
    expect(createInviteSecret()).not.toBe(secret)
  })

  it.each([
    ['not a string', 42],
    ['empty', ''],
    ['two parts', `${workspace}.${inviteId}`],
    ['four parts', `${workspace}.${inviteId}.${'a'.repeat(43)}.x`],
    ['a workspace that is not a uuid', `workspace.${inviteId}.${'a'.repeat(43)}`],
    ['an invite id that is not a document id', `${workspace}.invite.${'a'.repeat(43)}`],
    ['a short secret', `${workspace}.${inviteId}.${'a'.repeat(42)}`],
    ['a secret with other characters', `${workspace}.${inviteId}.${'a'.repeat(42)}=`],
    ['spaces around', ` ${workspace}.${inviteId}.${'a'.repeat(43)} `]
  ])('rejects %s', (_name, value) => {
    expect(parseInviteToken(value)).toBeUndefined()
  })
})

describe('invite validity', () => {
  const secret = createInviteSecret()
  const invite: Pick<MeetingGuestInvite, 'secretHash' | 'expiresOn' | 'revokedOn'> = {
    secretHash: hashInviteSecret(secret),
    expiresOn: now + day
  }
  const active = { status: MeetingStatus.Active }

  it('accepts the secret of a live invite of an unfinished meeting', () => {
    expect(isInviteUsable(invite, active, secret, now)).toBe(true)
    expect(isInviteUsable(invite, { status: MeetingStatus.Scheduled }, secret, now)).toBe(true)
  })

  it('stores a hash that is not the secret', () => {
    expect(invite.secretHash).not.toContain(secret)
  })

  it('refuses another secret', () => {
    expect(isInviteUsable(invite, active, createInviteSecret(), now)).toBe(false)
  })

  it('refuses a revoked invite', () => {
    expect(isInviteUsable({ ...invite, revokedOn: now - 1 }, active, secret, now)).toBe(false)
  })

  it('refuses an expired invite', () => {
    expect(isInviteUsable(invite, active, secret, invite.expiresOn)).toBe(false)
  })

  it('refuses an invite of a finished or missing meeting, and a missing invite', () => {
    expect(isInviteUsable(invite, { status: MeetingStatus.Finished }, secret, now)).toBe(false)
    expect(isInviteUsable(invite, undefined, secret, now)).toBe(false)
    expect(isInviteUsable(undefined, active, secret, now)).toBe(false)
  })

  it('refuses a stored hash of another length', () => {
    expect(isInviteUsable({ ...invite, secretHash: 'abcd' }, active, secret, now)).toBe(false)
  })
})

describe('invite expiration', () => {
  it('lives for the minimal time when the meeting is soon or has no schedule', () => {
    expect(getInviteExpiration({}, now)).toBe(now + INVITE_MIN_TTL_MS)
    expect(getInviteExpiration({ meetingScheduledDate: now + 7 * day }, now)).toBe(now + INVITE_MIN_TTL_MS)
  })

  it('lives until a day after the start of a meeting planned far ahead', () => {
    const start = now + 90 * day
    expect(getInviteExpiration({ meetingScheduledDate: start }, now)).toBe(start + INVITE_TTL_AFTER_START_MS)
  })
})
