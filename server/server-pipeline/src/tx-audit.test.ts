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
  type Account,
  type AccountUuid,
  type Class,
  DOMAIN_MODEL,
  DOMAIN_SPACE,
  DOMAIN_USER_GROUP,
  type Doc,
  type Hierarchy,
  type MeasureContext,
  type Mixin,
  type ModelDb,
  MeasureMetricsContext,
  type Ref,
  type SessionData,
  type Space,
  systemAccountUuid,
  type TypedSpace,
  TxFactory,
  TxProcessor,
  type UserGroup,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import {
  type AuditRecord,
  type DbAdapter,
  type DBAdapterManager,
  type AuditEvent,
  type Middleware,
  type PipelineContext,
  setAuditEventWriter
} from '@hcengineering/server-core'
import { TxAuditMiddleware, type TxAuditRule } from './tx-audit'
import { userGroupAuditRules } from './user-group-audit'

const groupId = 'group-1' as Ref<UserGroup>
const spaceId = 'space-1' as Ref<TypedSpace>
const actor = 'actor' as AccountUuid
const alice = 'alice' as AccountUuid
const bob = 'bob' as AccountUuid
const workspaceUuid = 'workspace-1' as WorkspaceUuid
const factory = new TxFactory(core.account.System)
const createGroup = factory.createTxCreateDoc(
  core.class.UserGroup,
  core.space.UserGroups,
  {
    name: 'Editors',
    members: [alice]
  },
  groupId
)
const group = TxProcessor.createDoc2Doc(createGroup)
const spaceDoc: Partial<TypedSpace> = {
  _id: spaceId,
  _class: core.class.TypedSpace,
  name: 'Project',
  groups: [groupId]
}
const hierarchy: Pick<Hierarchy, 'getDomain' | 'isDerived'> = {
  getDomain: (_class) =>
    _class === core.class.UserGroup ? DOMAIN_USER_GROUP : _class === core.class.Class ? DOMAIN_MODEL : DOMAIN_SPACE,
  isDerived: (_class, base) => _class === base || (_class === core.class.TypedSpace && base === core.class.Space)
}

async function setup (
  stored: Doc[],
  error?: Error,
  session: Partial<SessionData> = {},
  rules: TxAuditRule[] = userGroupAuditRules
): Promise<{
  middleware: Middleware
  ctx: MeasureContext<SessionData>
  events: AuditRecord[]
  load: jest.Mock
}> {
  const load = jest.fn<ReturnType<DbAdapter['load']>, Parameters<DbAdapter['load']>>(async (_ctx, _domain, ids) =>
    stored.filter((doc) => ids.includes(doc._id))
  )
  const adapter: Pick<DbAdapter, 'load'> = { load }
  const adapterManager: Pick<DBAdapterManager, 'getAdapter'> = { getAdapter: () => adapter as DbAdapter }
  const workspace: Partial<WorkspaceIds> = { uuid: workspaceUuid }
  const context: Partial<PipelineContext> = {
    workspace: workspace as WorkspaceIds,
    hierarchy: hierarchy as Hierarchy,
    adapterManager: adapterManager as DBAdapterManager,
    modelDb: { findObject: (_id: Ref<Doc>) => stored.find((doc) => doc._id === _id) } as unknown as ModelDb
  }
  const account: Pick<Account, 'uuid'> = { uuid: actor }
  const metrics = new MeasureMetricsContext('audit-test', {})
  const ctx = metrics as MeasureContext<SessionData>
  ctx.contextData = { account: account as Account, ...session } as unknown as SessionData
  const next: Pick<Middleware, 'tx'> = {
    tx: async () => {
      if (error !== undefined) throw error
      return {}
    }
  }
  const events: AuditRecord[] = []
  setAuditEventWriter('test', async (_ctx, event) => {
    events.push(event)
  })
  const creator = TxAuditMiddleware.create(rules)
  const middleware = (await creator(ctx, context as PipelineContext, next as Middleware)) as Middleware
  return { middleware, ctx, events, load }
}

afterEach(() => {
  setAuditEventWriter('test', undefined)
})

test('records a created group with its initial members and authenticated actor', async () => {
  const { middleware, ctx, events } = await setup([])
  await middleware.tx(ctx, [createGroup])
  expect(events).toMatchObject([
    {
      event: 'workspace.user-group.create',
      workspaceUuid,
      actorAccountUuid: actor,
      targetId: groupId,
      groupName: 'Editors',
      addedAccounts: [alice]
    }
  ])
})

test('records the rename and membership changes once for a batch', async () => {
  const rename = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, { name: 'Reviewers' })
  const update = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, { members: [bob] })
  const { middleware, ctx, events } = await setup([group])
  await middleware.tx(ctx, [rename, update])
  expect(events).toMatchObject([
    { event: 'workspace.user-group.rename', previousGroupName: 'Editors', groupName: 'Reviewers' },
    { event: 'workspace.user-group.members.change', addedAccounts: [bob], removedAccounts: [alice] }
  ])
})

test('records the group binding and unbinding on a space', async () => {
  const bound = spaceDoc as TypedSpace
  const unbound: TypedSpace = { ...bound, groups: [] }
  const bind = factory.createTxUpdateDoc(core.class.TypedSpace, core.space.Space, spaceId, {
    $push: { groups: groupId }
  })
  const unbind = factory.createTxUpdateDoc(core.class.TypedSpace, core.space.Space, spaceId, {
    $unset: { groups: true }
  })
  const binding = await setup([unbound])
  await binding.middleware.tx(binding.ctx, [bind])
  expect(binding.events).toMatchObject([
    {
      event: 'workspace.user-group.bindings.change',
      targetId: spaceId,
      spaceName: 'Project',
      addedGroups: [groupId]
    }
  ])
  const unbinding = await setup([bound])
  await unbinding.middleware.tx(unbinding.ctx, [unbind])
  expect(unbinding.events).toMatchObject([
    {
      event: 'workspace.user-group.bindings.change',
      targetId: spaceId,
      removedGroups: [groupId]
    }
  ])
})

test('records deletion without duplicating derived binding cleanup', async () => {
  const derived = new TxFactory(core.account.System, true)
  const cleanup = derived.createTxUpdateDoc(core.class.TypedSpace, core.space.Space, spaceId, {
    $pull: { groups: groupId }
  })
  const remove = factory.createTxRemoveDoc(core.class.UserGroup, core.space.UserGroups, groupId)
  const { middleware, ctx, events } = await setup([group, spaceDoc as TypedSpace])
  await middleware.tx(ctx, [remove, cleanup])
  expect(events).toMatchObject([{ event: 'workspace.user-group.delete', targetId: groupId, groupName: 'Editors' }])
})

test('omits unsupported, unchanged and failed writes', async () => {
  const update = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, { members: [alice] })
  const direct = factory.createTxUpdateDoc(core.class.TypedSpace, core.space.Space, spaceId, { directMembers: [alice] })
  const unchanged = await setup([group])
  await unchanged.middleware.tx(unchanged.ctx, [direct])
  expect(unchanged.load).not.toHaveBeenCalled()
  await unchanged.middleware.tx(unchanged.ctx, [update])
  expect(unchanged.events).toEqual([])

  const failure = new Error('write failed')
  const remove = factory.createTxRemoveDoc(core.class.UserGroup, core.space.UserGroups, groupId)
  const failed = await setup([group], failure)
  await expect(failed.middleware.tx(failed.ctx, [remove])).rejects.toBe(failure)
  expect(failed.events).toEqual([])
})

test('omits operators that the storage ignores next to plain fields', async () => {
  const update = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, {
    name: 'Reviewers',
    $push: { members: bob }
  })
  const { middleware, ctx, events } = await setup([group])
  await middleware.tx(ctx, [update])
  expect(events.map(({ event }) => event)).toEqual(['workspace.user-group.rename'])
})

test('does not wait for the delivery', async () => {
  const { middleware, ctx } = await setup([])
  const writer = jest.fn(async () => {
    await new Promise<void>(() => {})
  })
  setAuditEventWriter('test', writer)
  await expect(middleware.tx(ctx, [createGroup])).resolves.toEqual({})
  expect(writer).toHaveBeenCalledTimes(1)
})

test('keeps the write when the stored document can not be read', async () => {
  const { middleware, ctx, events, load } = await setup([group])
  load.mockRejectedValue(new Error('read failed'))
  const remove = factory.createTxRemoveDoc(core.class.UserGroup, core.space.UserGroups, groupId)
  await expect(middleware.tx(ctx, [remove])).resolves.toEqual({})
  expect(events).toEqual([])
})

test('records a channel binding and the service of a system actor', async () => {
  const channelClass = 'chunter:class:Channel' as Ref<Class<Space>>
  const channelId = 'channel-1' as Ref<Space>
  const channel: Partial<Space> = { _id: channelId, _class: channelClass, name: 'general' }
  const bind = factory.createTxUpdateDoc(channelClass, core.space.Space, channelId, { groups: [groupId] })
  const system: Pick<Account, 'uuid'> = { uuid: systemAccountUuid }
  const { middleware, ctx, events } = await setup([channel as Space], undefined, {
    account: system as Account,
    service: 'import'
  })
  await middleware.tx(ctx, [bind])
  expect(events).toMatchObject([
    { targetType: 'space', targetId: channelId, addedGroups: [groupId], actorService: 'import' }
  ])
  expect(events[0].actorAccountUuid).toBeUndefined()
})

test('splits long account lists into chunks of one operation', async () => {
  const members = Array.from({ length: 150 }, (_, index) => `account-${index}` as AccountUuid)
  const update = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, { members })
  const { middleware, ctx, events } = await setup([group])
  await middleware.tx(ctx, [update])
  expect(events).toMatchObject([
    { chunkIndex: 0, chunkCount: 2, operationId: update._id },
    { chunkIndex: 1, chunkCount: 2, operationId: update._id, removedAccounts: [alice] }
  ])
  expect(events[0].removedAccounts).toBeUndefined()
  expect([...(events[0].addedAccounts as string[]), ...(events[1].addedAccounts as string[])]).toEqual(members)
})

test('treats a stored list without a value as empty', async () => {
  const empty = { ...group, members: null } as unknown as UserGroup
  const update = factory.createTxUpdateDoc(core.class.UserGroup, core.space.UserGroups, groupId, { members: [bob] })
  const { middleware, ctx, events } = await setup([empty])
  await middleware.tx(ctx, [update])
  expect(events).toMatchObject([{ event: 'workspace.user-group.members.change', addedAccounts: [bob] }])
})

describe('other rules', () => {
  const describeChange = (before: Doc | undefined, after: Doc | undefined): AuditEvent[] => [
    { event: 'workspace.rename', before: JSON.stringify(before), after: JSON.stringify(after) }
  ]

  test('applies a mixin to the stored document', async () => {
    const mixin = 'test:mixin:Roles' as Ref<Mixin<Doc>>
    const rule: TxAuditRule = {
      targetType: 'space',
      matches: (tx) => tx._class === core.class.TxMixin,
      events: (before, after) => describeChange((before as any)?.[mixin], (after as any)?.[mixin])
    }
    const roles = { role: [alice] }
    const assign = factory.createTxMixin(spaceId, core.class.TypedSpace, core.space.Space, mixin, roles)
    const { middleware, ctx, events, load } = await setup([spaceDoc as TypedSpace], undefined, {}, [rule])
    await middleware.tx(ctx, [assign])
    expect(events).toMatchObject([{ targetType: 'space', targetId: spaceId, after: JSON.stringify(roles) }])
    expect(events[0].before).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(1)
  })

  test('reads a model document from the model and gives every matched rule the change', async () => {
    const typeId = 'test:class:Type' as Ref<Class<Doc>>
    const type = { _id: typeId, _class: core.class.Class, label: 'Old' } as unknown as Doc
    const rule = (targetType: string): TxAuditRule => ({
      targetType,
      matches: (tx) => tx.objectClass === core.class.Class,
      events: (before, after) => describeChange((before as any)?.label, (after as any)?.label)
    })
    const update = factory.createTxUpdateDoc(core.class.Class, core.space.Model, typeId, { label: 'New' } as any)
    const { middleware, ctx, events, load } = await setup([type], undefined, {}, [rule('type'), rule('other')])
    await middleware.tx(ctx, [update])
    expect(events).toMatchObject([
      { targetType: 'type', targetId: typeId, before: '"Old"', after: '"New"' },
      { targetType: 'other', targetId: typeId }
    ])
    expect(load).not.toHaveBeenCalled()
  })
})
