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

import core, {
  AccountRole,
  generateId,
  generateUuid,
  MeasureMetricsContext,
  systemAccountUuid,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type Hierarchy,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxAccessLevel,
  TxFactory
} from '@hcengineering/core'
import type { Middleware, PipelineContext, TxMiddlewareResult } from '@hcengineering/server-core'
import { GuestPermissionsMiddleware } from '../guestPermissions'

interface GuestRecord extends Doc {
  status: string
}

const SYSTEM_ONLY_CLASS = 'test:class:SystemOnly' as Ref<Class<GuestRecord>>
const REGULAR_CLASS = 'test:class:Regular' as Ref<Class<GuestRecord>>
const UNKNOWN_CLASS = 'test:class:Unknown' as Ref<Class<GuestRecord>>
const SPACE = 'test:space:Meeting' as Ref<Space>

function makeAccount (role: AccountRole, uuid: AccountUuid = generateUuid() as AccountUuid): Account {
  const account: Account = {
    uuid,
    role,
    primarySocialId: 'test' as PersonId,
    socialIds: ['test' as PersonId],
    fullSocialIds: []
  }
  return account
}

function makeCtx (account: Account): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const contextData: Partial<SessionData> = { account }
  ctx.contextData = contextData as SessionData
  return ctx
}

async function makeMiddleware (next: jest.Mock): Promise<GuestPermissionsMiddleware> {
  const systemOnly: Partial<TxAccessLevel> = { systemOnly: true }
  const hierarchy: Partial<Hierarchy> = {
    hasClass: (_class) => _class !== UNKNOWN_CLASS,
    isDerived: () => false,
    classHierarchyMixin: (_class) => (_class === SYSTEM_ONLY_CLASS ? systemOnly : undefined) as any
  }
  const context: Partial<PipelineContext> = { hierarchy: hierarchy as Hierarchy, contextVars: {} }
  const nextMiddleware: Partial<Middleware> = {
    tx: async (_ctx: MeasureContext, txes: Tx[]): Promise<TxMiddlewareResult> => {
      next(txes)
      return {}
    }
  }
  return await GuestPermissionsMiddleware.create(
    new MeasureMetricsContext('test', {}),
    context as PipelineContext,
    nextMiddleware as Middleware
  )
}

const factory = new TxFactory('test' as PersonId)
const createTx = (objectClass: Ref<Class<GuestRecord>>): Tx =>
  factory.createTxCreateDoc(objectClass, SPACE, { status: 'waiting' })
const updateTx = (objectClass: Ref<Class<GuestRecord>>): Tx =>
  factory.createTxUpdateDoc(objectClass, SPACE, generateId(), { status: 'admitted' })
const removeTx = (objectClass: Ref<Class<GuestRecord>>): Tx =>
  factory.createTxRemoveDoc(objectClass, SPACE, generateId())

describe('GuestPermissionsMiddleware: classes only the system account writes', () => {
  it.each([AccountRole.Guest, AccountRole.User, AccountRole.Maintainer, AccountRole.Owner, AccountRole.Admin])(
    'refuses %s to create, update or remove',
    async (role) => {
      for (const tx of [createTx(SYSTEM_ONLY_CLASS), updateTx(SYSTEM_ONLY_CLASS), removeTx(SYSTEM_ONLY_CLASS)]) {
        const next = jest.fn()
        const mw = await makeMiddleware(next)
        await expect(mw.tx(makeCtx(makeAccount(role)), [tx])).rejects.toThrow()
        expect(next).not.toHaveBeenCalled()
      }
    }
  )

  it('refuses a write nested in an apply', async () => {
    const next = jest.fn()
    const mw = await makeMiddleware(next)
    const apply = factory.createTxApplyIf(
      core.space.Workspace,
      undefined,
      [],
      [],
      [
        factory.createTxCreateDoc(REGULAR_CLASS, SPACE, { status: 'waiting' }),
        factory.createTxCreateDoc(SYSTEM_ONLY_CLASS, SPACE, { status: 'waiting' })
      ],
      undefined
    )
    await expect(mw.tx(makeCtx(makeAccount(AccountRole.Owner)), [apply])).rejects.toThrow()
    expect(next).not.toHaveBeenCalled()
  })

  it('refuses the whole batch when one tx writes such a class', async () => {
    const next = jest.fn()
    const mw = await makeMiddleware(next)
    await expect(
      mw.tx(makeCtx(makeAccount(AccountRole.User)), [createTx(REGULAR_CLASS), updateTx(SYSTEM_ONLY_CLASS)])
    ).rejects.toThrow()
    expect(next).not.toHaveBeenCalled()
  })

  it('lets the system account write', async () => {
    const next = jest.fn()
    const mw = await makeMiddleware(next)
    const txes = [createTx(SYSTEM_ONLY_CLASS), updateTx(SYSTEM_ONLY_CLASS), removeTx(SYSTEM_ONLY_CLASS)]
    await mw.tx(makeCtx(makeAccount(AccountRole.Owner, systemAccountUuid)), txes)
    expect(next).toHaveBeenCalledWith(txes)
  })

  it('leaves other classes and unknown classes to the rules that follow', async () => {
    const next = jest.fn()
    const mw = await makeMiddleware(next)
    const txes = [createTx(REGULAR_CLASS), updateTx(UNKNOWN_CLASS)]
    await mw.tx(makeCtx(makeAccount(AccountRole.User)), txes)
    expect(next).toHaveBeenCalledWith(txes)
  })
})
