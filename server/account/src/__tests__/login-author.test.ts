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
  NoMetricsContext,
  SocialIdType,
  systemAccountUuid,
  type PersonId,
  type WorkspaceUuid
} from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import serverToken, { decodeToken, generateToken } from '@hcengineering/server-token'
import { getLoginInfoByToken, getLoginWithWorkspaceInfo } from '../operations'
import { accountPlugin } from '../plugin'
import type { AccountDB, ApiKey, Query, SocialId } from '../types'
import { account, identityDatabase } from './external-access-fixture'
import { selectWorkspace } from '../utils'

const workspace = 'a8a3cc87-17ad-4f38-9008-6388ab1d36ee' as WorkspaceUuid
const emailId = 'email-author' as PersonId
const humanId = 'human-author' as PersonId
const externalId = 'external-author' as PersonId
const ctx = new NoMetricsContext()

function fixture (): AccountDB {
  const { db, identities } = identityDatabase()
  const socialIds: SocialId[] = [
    {
      _id: emailId,
      type: SocialIdType.EMAIL,
      value: 'ben@example.test',
      key: 'email:ben@example.test',
      personUuid: account,
      verifiedOn: 1
    },
    {
      _id: humanId,
      type: SocialIdType.HULY,
      value: account,
      key: `huly:${account}`,
      personUuid: account,
      verifiedOn: 1
    },
    {
      _id: externalId,
      type: SocialIdType.EXTERNAL,
      value: `${account}:codex`,
      key: `external:${account}:codex`,
      personUuid: account,
      verifiedOn: 1
    }
  ]
  for (const identity of socialIds) identities.set(identity.value, identity)
  db.socialId.findOne = jest.fn(async (query: Query<SocialId>) => {
    return (
      [...identities.values()].find(
        (identity) =>
          identity._id === query._id &&
          identity.personUuid === query.personUuid &&
          (query.type === undefined || identity.type === query.type) &&
          (query.value === undefined || identity.value === query.value) &&
          (query.isDeleted === undefined || identity.isDeleted !== true) &&
          (query.verifiedOn === undefined || (identity.verifiedOn ?? 0) > 0)
      ) ?? null
    )
  })
  db.socialId.find = jest.fn().mockImplementation(async () => [...identities.values()])
  const personCollection: Partial<AccountDB['person']> = {
    findOne: jest.fn().mockResolvedValue({ uuid: account, firstName: 'Ben', lastName: 'Liden' })
  }
  db.person = personCollection as AccountDB['person']
  db.getAccountWorkspaces = jest.fn().mockResolvedValue([])
  db.getWorkspaceRoles = jest.fn().mockResolvedValue(new Map())
  db.getWorkspaceRole = jest.fn().mockResolvedValue(AccountRole.User)
  const workspaceCollection: Partial<AccountDB['workspace']> = {
    findOne: jest.fn().mockResolvedValue({ uuid: workspace, url: 'ws1', name: 'Workspace 1' })
  }
  db.workspace = workspaceCollection as AccountDB['workspace']
  const accountCollection: Partial<AccountDB['account']> = { findOne: jest.fn().mockResolvedValue({ uuid: account }) }
  db.account = accountCollection as AccountDB['account']
  const statusCollection: Partial<AccountDB['workspaceStatus']> = { findOne: jest.fn().mockResolvedValue(null) }
  db.workspaceStatus = statusCollection as AccountDB['workspaceStatus']
  const apiKey: ApiKey = {
    id: 'key-1',
    name: 'Codex',
    accountUuid: account,
    workspaceUuid: workspace,
    createdOn: 1
  }
  const apiKeys: Partial<AccountDB['apiKey']> = { findOne: jest.fn().mockResolvedValue(apiKey) }
  db.apiKey = apiKeys as AccountDB['apiKey']
  return db
}

beforeEach(() => {
  setMetadata(serverToken.metadata.Secret, 'login-author-test-secret')
  setMetadata(serverToken.metadata.Service, undefined)
  setMetadata(accountPlugin.metadata.Transactors, 'http://transactor.test;http://transactor.test;')
})

it('preserves the first ordinary social identity while selecting the primary identity separately', async () => {
  const login = await getLoginWithWorkspaceInfo(ctx, fixture(), null, generateToken(account, workspace))
  expect(login.socialId).toBe(emailId)
  expect(login.primarySocialId).toBe(humanId)
})

it('keeps deleted identities in history without selecting them as authors', async () => {
  const db = fixture()
  const identities = await db.socialId.find({ personUuid: account })
  jest
    .mocked(db.socialId.find)
    .mockResolvedValue(
      identities.map((identity) => (identity._id === emailId ? { ...identity, isDeleted: true } : identity))
    )
  const login = await getLoginWithWorkspaceInfo(ctx, db, null, generateToken(account, workspace))

  expect(login.socialIds).toContainEqual(expect.objectContaining({ _id: emailId, isDeleted: true }))
  expect(login.socialId).toBe(humanId)
})

it('returns the credential-bound external identity even when the user has a normal primary identity', async () => {
  const login = await getLoginWithWorkspaceInfo(
    ctx,
    fixture(),
    null,
    generateToken(account, workspace, {
      socialId: externalId
    })
  )
  expect(login.socialId).toBe(externalId)
  expect(login.primarySocialId).toBe(humanId)
})

it('preserves the ordinary API key author', async () => {
  const db = fixture()
  const login = await getLoginWithWorkspaceInfo(ctx, db, null, generateToken(account, workspace, { apiKey: 'key-1' }))
  expect(login.socialId).toBe(emailId)
  expect(login.primarySocialId).toBe(humanId)
  expect(db.apiKey.findOne).toHaveBeenCalledTimes(1)
})

it('rejects a revoked API key before selecting an author', async () => {
  const db = fixture()
  jest.mocked(db.apiKey.findOne).mockResolvedValue(null)
  await expect(
    getLoginWithWorkspaceInfo(ctx, db, null, generateToken(account, workspace, { apiKey: 'key-1' }))
  ).rejects.toThrow()
  expect(db.socialId.find).not.toHaveBeenCalled()
})

it.each([false, true])('returns personal and acting identities (API key: %s)', async (apiKey) => {
  const db = fixture()
  const token = generateToken(account, workspace, apiKey ? { apiKey: 'key-1' } : undefined)
  const login = await getLoginInfoByToken(ctx, db, null, token)
  expect(login).toMatchObject({ primarySocialId: humanId, socialId: emailId })
  if (apiKey) expect(db.apiKey.findOne).toHaveBeenCalledTimes(1)
})

it('validates an external OAuth author in the lightweight login response', async () => {
  const db = fixture()
  const login = await getLoginInfoByToken(
    ctx,
    db,
    null,
    generateToken(account, workspace, {
      socialId: externalId
    })
  )
  expect(login).toMatchObject({ primarySocialId: humanId, socialId: externalId })
})

it.each([getLoginInfoByToken, getLoginWithWorkspaceInfo])(
  'uses the signed personal author even when an API key is also present (%p)',
  async (method) => {
    const db = fixture()
    const login = await method(
      ctx,
      db,
      null,
      generateToken(account, workspace, {
        apiKey: 'key-1',
        socialId: humanId
      })
    )
    expect(login).toMatchObject({ primarySocialId: humanId, socialId: humanId })
  }
)

it.each([undefined, humanId])(
  'preserves the author claim during an API key workspace exchange (%s)',
  async (socialId) => {
    const db = fixture()
    const extra: Record<string, string> = {
      apiKey: 'key-1',
      ...(socialId === undefined ? {} : { socialId })
    }
    const login = await selectWorkspace(ctx, db, null, generateToken(account, workspace, extra), {
      workspaceUrl: 'ws1',
      kind: 'external'
    })
    if (login.token === undefined) throw new Error('Missing workspace token')
    expect(login.socialId).toBe(socialId)
    expect(decodeToken(login.token).extra?.socialId).toBe(socialId)
    expect(decodeToken(login.token).extra?.apiKey).toBe('key-1')
    expect(db.socialId.insertOne).not.toHaveBeenCalled()
  }
)

it.each([getLoginInfoByToken, getLoginWithWorkspaceInfo])(
  'does not select an external identity for ordinary access (%p)',
  async (method) => {
    const db = fixture()
    const identities = await db.socialId.find({ personUuid: account })
    jest
      .mocked(db.socialId.find)
      .mockResolvedValue([
        ...identities.filter((identity) => identity.type === SocialIdType.EXTERNAL),
        ...identities.filter((identity) => identity.type !== SocialIdType.EXTERNAL)
      ])
    const login = await method(ctx, db, null, generateToken(account, workspace))
    expect(login).toMatchObject({ primarySocialId: humanId, socialId: emailId })
  }
)

it.each([getLoginInfoByToken, getLoginWithWorkspaceInfo])('rejects a missing signed identity (%p)', async (method) => {
  await expect(
    method(ctx, fixture(), null, generateToken(account, workspace, { socialId: 'missing-author' }))
  ).rejects.toThrow()
})

it.each(['foreign', 'deleted', 'unverified'])('rejects a %s signed identity', async (kind) => {
  for (const method of [getLoginInfoByToken, getLoginWithWorkspaceInfo]) {
    const db = fixture()
    const identities = await db.socialId.find({ personUuid: account })
    const identity = identities.find((identity) => identity._id === externalId)
    if (identity === undefined) throw new Error('Missing identity fixture')
    if (kind === 'foreign') identity.personUuid = systemAccountUuid
    if (kind === 'deleted') identity.isDeleted = true
    if (kind === 'unverified') identity.verifiedOn = 0
    await expect(method(ctx, db, null, generateToken(account, workspace, { socialId: externalId }))).rejects.toThrow()
  }
})

it('continues to reject revoked keys and removed workspace memberships', async () => {
  const revoked = fixture()
  jest.mocked(revoked.apiKey.findOne).mockResolvedValue(null)
  await expect(
    getLoginInfoByToken(ctx, revoked, null, generateToken(account, workspace, { apiKey: 'key-1' }))
  ).rejects.toThrow()
  const removed = fixture()
  jest.mocked(removed.getWorkspaceRole).mockResolvedValue(null)
  await expect(
    getLoginInfoByToken(ctx, removed, null, generateToken(account, workspace, { apiKey: 'key-1' }))
  ).rejects.toThrow()
})
