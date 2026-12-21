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
  type WorkspaceUuid
} from '@hcengineering/core'
import platform, { PlatformError, setMetadata, Severity, Status } from '@hcengineering/platform'
import serverToken, { generateToken } from '@hcengineering/server-token'
import type { Request, Response } from 'express'
import { requireMember } from '../auth'

jest.mock('../config', () => ({ __esModule: true, default: { Secret: 'secret', ApiKey: 'key', ApiSecret: 'lk' } }))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const otherWorkspace = '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' as WorkspaceUuid
const user = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid

function request (token: string | undefined, body: Record<string, unknown> = { meetingId: 'meeting' }): Request {
  return { headers: token !== undefined ? { authorization: `Bearer ${token}` } : {}, body } as unknown as Request
}

function response (): Response & { statusCode?: number } {
  const res: any = {}
  res.status = jest.fn((code: number) => {
    res.statusCode = code
    return res
  })
  res.send = jest.fn(() => res)
  return res
}

function loginInfo (role: AccountRole, account: AccountUuid = user, ws: WorkspaceUuid = workspace): unknown {
  return { account, workspace: ws, workspaceUrl: 'ws', endpoint: 'ws://transactor', token: 't', role }
}

describe('requireMember', () => {
  beforeAll(() => {
    setMetadata(serverToken.metadata.Secret, 'secret')
    setMetadata(serverToken.metadata.Service, 'love')
  })

  const memberToken = (): string => generateToken(user, workspace)

  it('accepts a workspace member with the required role', async () => {
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.User, async () =>
      loginInfo(AccountRole.User)
    )
    expect(member).toMatchObject({ meetingId: 'meeting', workspaceId: workspace })
    expect(res.statusCode).toBeUndefined()
  })

  it('accepts a workspace guest where the guest role is enough', async () => {
    const member = await requireMember(request(memberToken()), response(), AccountRole.Guest, async () =>
      loginInfo(AccountRole.Guest)
    )
    expect(member).toBeDefined()
  })

  it('rejects a role below the required one', async () => {
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.User, async () =>
      loginInfo(AccountRole.Guest)
    )
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(403)
  })

  it.each([
    [
      'the token of a guest meeting link',
      () => generateToken(readOnlyGuestAccountUuid, workspace, { meetingId: 'meeting', workspaceUrl: 'ws' })
    ],
    ['the shared read-only guest', () => generateToken(readOnlyGuestAccountUuid, workspace)],
    ['the document guest', () => generateToken(docGuestAccountUuid, workspace)],
    ['a read-only derivative of a member token', () => generateToken(user, workspace, { readonly: 'true' })],
    ['a guest derivative of a member token', () => generateToken(user, workspace, { guest: 'true' })],
    ['a token signed with another secret', () => generateToken(user, workspace, undefined, 'other')],
    ['a token without a workspace', () => generateToken(user)]
  ])('rejects %s without asking the account service', async (_name, makeToken) => {
    const getLoginInfo = jest.fn(async () => loginInfo(AccountRole.Owner))
    const res = response()
    const member = await requireMember(request(makeToken()), res, AccountRole.Guest, getLoginInfo)
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(401)
    expect(getLoginInfo).not.toHaveBeenCalled()
  })

  it('rejects an account the account service resolves to another one', async () => {
    // The account service substitutes the shared read-only guest for a non-member when the workspace allows it
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.ReadOnlyGuest, async () =>
      loginInfo(AccountRole.ReadOnlyGuest, readOnlyGuestAccountUuid)
    )
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(401)
  })

  it('accepts a token issued on behalf of another account', async () => {
    const issuer = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as AccountUuid
    const onBehalf = generateToken(issuer, workspace, undefined, undefined, { sub: user })
    const member = await requireMember(request(onBehalf), response(), AccountRole.Guest, async () =>
      loginInfo(AccountRole.User)
    )
    expect(member).toBeDefined()
  })

  it('rejects a login info of another workspace', async () => {
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.Guest, async () =>
      loginInfo(AccountRole.Owner, user, otherWorkspace)
    )
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(401)
  })

  it('rejects when the account service refuses the token', async () => {
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.Guest, async () => {
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    })
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(401)
  })

  it('reports the account service being unavailable as such, not as a refusal', async () => {
    const res = response()
    const member = await requireMember(request(memberToken()), res, AccountRole.Guest, async () => {
      throw new Error('fetch failed')
    })
    expect(member).toBeUndefined()
    expect(res.statusCode).toBe(503)
  })

  it('rejects a request without a token', async () => {
    const res = response()
    expect(await requireMember(request(undefined), res, AccountRole.Guest, jest.fn())).toBeUndefined()
    expect(res.statusCode).toBe(401)
  })

  it('rejects a request without a meeting', async () => {
    const res = response()
    expect(await requireMember(request(memberToken(), {}), res, AccountRole.Guest, jest.fn())).toBeUndefined()
    expect(res.statusCode).toBe(400)
  })
})
