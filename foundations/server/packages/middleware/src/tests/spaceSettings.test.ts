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
  AccountRole,
  type AccountUuid,
  type Class,
  type Doc,
  type MeasureContext,
  MeasureMetricsContext,
  type PersonId,
  type Ref,
  type Role,
  type SessionData,
  type Space,
  type SpaceType,
  systemAccountUuid,
  toFindResult,
  type Tx,
  TxFactory,
  type TxUpdateDoc
} from '@hcengineering/core'
import type { Middleware, PipelineContext } from '@hcengineering/server-core'
import setting from '@hcengineering/setting'
import { getSpaceSettingsMode, SpaceSettingsMiddleware, type SpaceSettingsMode } from '../spaceSettings'

const CHANNEL = 'chunter:class:Channel' as Ref<Class<Space>>
const PROJECT = 'tracker:class:Project' as Ref<Class<Space>>
const DIRECT = 'chunter:class:DirectMessage' as Ref<Class<Space>>
const ISSUE = 'tracker:class:Issue' as Ref<Class<Doc>>
const SPACE_ID = 'space-1' as Ref<Space>

const PROJECT_TYPE = 'tracker:spaceType:Project' as Ref<SpaceType>
const PROJECT_MIXIN = 'tracker:mixin:ProjectTypeData' as Ref<Class<Space>>
const EDITOR_ROLE = 'role-editor' as Ref<Role>
const ARCHIVER_ROLE = 'role-archiver' as Ref<Role>
const ADMIN_ROLE = 'role-admin' as Ref<Role>
const SPACES_MIXIN = 'core:mixin:SpacesTypeData' as Ref<Class<Space>>

const ME = 'acc-me' as AccountUuid
const OWNER = 'acc-owner' as AccountUuid
const B = 'acc-b' as AccountUuid
const C = 'acc-c' as AccountUuid
const MY_SOCIAL = 'social-me' as PersonId

const ancestors: Record<string, string[]> = {
  [CHANNEL]: [CHANNEL, core.class.Space],
  [PROJECT]: [PROJECT, core.class.TypedSpace, core.class.Space],
  [DIRECT]: [DIRECT, core.class.Space],
  [core.class.TypedSpace]: [core.class.TypedSpace, core.class.Space],
  [ISSUE]: [ISSUE]
}

const spaceTypes = [
  { _id: PROJECT_TYPE, targetClass: PROJECT_MIXIN },
  { _id: core.spaceType.SpacesType, targetClass: SPACES_MIXIN }
]
const roles = [
  { _id: EDITOR_ROLE, attachedTo: PROJECT_TYPE, permissions: [core.permission.UpdateSpace] },
  { _id: ARCHIVER_ROLE, attachedTo: PROJECT_TYPE, permissions: [core.permission.ArchiveSpace] },
  {
    _id: ADMIN_ROLE,
    attachedTo: core.spaceType.SpacesType,
    permissions: [core.permission.UpdateObject, core.permission.DeleteObject]
  }
]

const factory = new TxFactory(MY_SOCIAL)

function sessionCtx (role: AccountRole, account: Partial<Account> = {}): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('test', {}) as unknown as MeasureContext<SessionData>
  const session: Partial<SessionData> = {
    account: { uuid: ME, role, primarySocialId: MY_SOCIAL, socialIds: [MY_SOCIAL], ...account } as unknown as Account,
    service: 'test'
  }
  ;(ctx as any).contextData = session
  return ctx
}

interface Setup {
  middleware: SpaceSettingsMiddleware
  sent: Tx[]
}

async function setup (stored: Doc[], mode: SpaceSettingsMode = 'enforce'): Promise<Setup> {
  const sent: Tx[] = []
  const next = {
    tx: async (_ctx: MeasureContext, txes: Tx[]) => {
      sent.push(...txes)
      return {}
    },
    findAll: async (_ctx: MeasureContext, _class: Ref<Class<Doc>>, query: any) =>
      toFindResult(stored.filter((it) => it._id === query._id)),
    handleBroadcast: async () => {}
  } as unknown as Middleware
  const context = {
    hierarchy: {
      isDerived: (_class: string, base: string) => (ancestors[_class] ?? [_class]).includes(base),
      // Declared by the chunter model for direct messages.
      classHierarchyMixin: (_class: string, mixin: string) =>
        mixin === core.mixin.MemberManagedSpace && (ancestors[_class] ?? [_class]).includes(DIRECT)
          ? { managedByMembers: true }
          : mixin === core.mixin.ManagerInvitedSpace && _class === CHANNEL
            ? { invitedByManagers: true }
            : undefined,
      // Mixin attributes are stored in the document under the mixin id.
      as: (doc: Record<string, any>, mixin: string) => doc[mixin] ?? {}
    },
    modelDb: {
      findAllSync: (_class: string, query: Record<string, any>) => {
        const docs: Array<Record<string, any>> = _class === core.class.SpaceType ? spaceTypes : roles
        return docs.filter((doc) => Object.entries(query).every(([key, value]) => doc[key] === value))
      }
    }
  } as unknown as PipelineContext
  const middleware = await SpaceSettingsMiddleware.createWithMode(mode, context, next)
  return { middleware, sent }
}

function channel (data: Partial<Space> = {}): Doc {
  const space: Partial<Space> = {
    _id: SPACE_ID,
    _class: CHANNEL,
    private: false,
    members: [OWNER, B],
    directMembers: [OWNER, B],
    owners: [OWNER],
    ...data
  }
  return space as Doc
}

function project (assignment: Record<string, AccountUuid[]> = {}, data: Partial<Space> = {}): Doc {
  const space: Record<string, unknown> = {
    _id: SPACE_ID,
    _class: PROJECT,
    type: PROJECT_TYPE,
    private: false,
    members: [OWNER, ME],
    directMembers: [OWNER, ME],
    owners: [OWNER],
    [PROJECT_MIXIN]: assignment,
    ...data
  }
  return space as unknown as Doc
}

/** `core.space.Space` with the given admins of all spaces. */
function allSpaces (admins: AccountUuid[]): Doc {
  const space: Record<string, unknown> = {
    _id: core.space.Space,
    _class: core.class.TypedSpace,
    type: core.spaceType.SpacesType,
    members: [],
    owners: [],
    [SPACES_MIXIN]: { [ADMIN_ROLE]: admins }
  }
  return space as unknown as Doc
}

function update (operations: Record<string, any>, _class = CHANNEL): TxUpdateDoc<Space> {
  return factory.createTxUpdateDoc(_class, core.space.Space, SPACE_ID, operations as any)
}

const user = (): MeasureContext<SessionData> => sessionCtx(AccountRole.User)

async function expectForbidden (stored: Doc[], ctx: MeasureContext<SessionData>, tx: Tx): Promise<void> {
  const { middleware, sent } = await setup(stored)
  await expect(middleware.tx(ctx, [tx])).rejects.toThrow()
  expect(sent).toHaveLength(0)
}

async function expectAllowed (stored: Doc[], ctx: MeasureContext<SessionData>, tx: Tx): Promise<void> {
  const { middleware, sent } = await setup(stored)
  await middleware.tx(ctx, [tx])
  expect(sent).toEqual([tx])
}

describe('SpaceSettingsMiddleware', () => {
  describe('settings of a space without a space type', () => {
    it.each([
      ['name', { name: 'renamed' }],
      ['description', { description: 'text' }],
      ['topic', { topic: 'text' }],
      ['private', { private: true }],
      ['archived', { archived: true }],
      ['owners', { owners: [ME] }],
      ['owners by $push', { $push: { owners: ME } }],
      ['autoJoin', { autoJoin: true }],
      ['groups', { groups: [] }],
      ['$unset', { $unset: { description: true } }],
      ['a dotted attribute', { 'name.x': 1 }]
    ])('rejects a member changing %s', async (_name, ops) => {
      await expectForbidden([channel({ members: [OWNER, ME], directMembers: [OWNER, ME] })], user(), update(ops))
    })

    it('allows the owner of the space', async () => {
      const stored = [channel({ owners: [ME] })]
      await expectAllowed(stored, user(), update({ name: 'renamed', private: true, archived: true, owners: [ME, B] }))
    })

    it('lets the creator manage a space without owners', async () => {
      await expectAllowed([channel({ owners: [], createdBy: MY_SOCIAL })], user(), update({ name: 'renamed' }))
      await expectAllowed([channel({ owners: undefined, createdBy: MY_SOCIAL })], user(), update({ archived: true }))
    })

    it('does not let the creator manage a space that has owners', async () => {
      await expectForbidden([channel({ createdBy: MY_SOCIAL })], user(), update({ name: 'renamed' }))
    })

    it('lets every participant manage a direct message, nobody else', async () => {
      const convert = update({ _class: CHANNEL, name: 'channel', owners: [ME] }, DIRECT)
      const direct = (members: AccountUuid[]): Doc =>
        channel({ _class: DIRECT, private: true, owners: undefined, members, directMembers: members })
      await expectAllowed([direct([ME, B])], user(), convert)
      await expectForbidden([direct([B, C])], user(), convert)
    })

    it('allows the workspace owner without reading the space', async () => {
      await expectAllowed([], sessionCtx(AccountRole.Owner), update({ name: 'renamed' }))
    })

    it('allows the system account', async () => {
      await expectAllowed([channel()], sessionCtx(AccountRole.User, { uuid: systemAccountUuid }), update({ name: 'x' }))
    })

    it('does not let a maintainer change settings', async () => {
      await expectForbidden([channel()], sessionCtx(AccountRole.Maintainer), update({ name: 'renamed' }))
      await expectForbidden([channel()], sessionCtx(AccountRole.Maintainer), update({ archived: true }))
    })

    it('lets a maintainer administrate the access', async () => {
      const ops = { owners: [B], autoJoin: true, autoJoinForRoles: [], groups: [], directMembers: [B] }
      await expectAllowed([channel()], sessionCtx(AccountRole.Maintainer), update(ops))
    })

    it('rejects a guest renaming a space', async () => {
      await expectForbidden([channel()], sessionCtx(AccountRole.Guest), update({ name: 'renamed' }))
    })

    it('checks transactions inside an apply', async () => {
      const apply = factory.createTxApplyIf(
        core.space.Workspace,
        'scope',
        [],
        [],
        [update({ name: 'renamed' })],
        undefined
      )
      await expectForbidden([channel()], user(), apply)
    })

    it('ignores documents that are not spaces', async () => {
      const tx = factory.createTxUpdateDoc(ISSUE, SPACE_ID, 'issue-1' as Ref<Doc>, { name: 'x' } as any)
      await expectAllowed([], user(), tx)
    })
  })

  describe('counters', () => {
    it('allows everybody to increment the sequence, without reading the space', async () => {
      await expectAllowed([], user(), update({ $inc: { sequence: 1 } }, PROJECT))
    })

    it.each([
      ['a negative step', -1],
      ['a zero step', 0],
      ['a fractional step', 0.5],
      ['a huge step', 1_000_000],
      ['a step that is not a number', '1']
    ])('rejects %s', async (_name, step) => {
      await expectForbidden([project()], user(), update({ $inc: { sequence: step } }, PROJECT))
    })

    it('rejects a plain write of the sequence', async () => {
      await expectForbidden([project()], user(), update({ sequence: 100 }, PROJECT))
    })

    it('rejects an increment of another attribute', async () => {
      await expectForbidden([project()], user(), update({ $inc: { sequence: 1, other: 1 } }, PROJECT))
    })
  })

  describe('members', () => {
    it('lets everybody join a public space', async () => {
      await expectAllowed([channel()], user(), update({ $push: { directMembers: ME } }))
    })

    it('rejects joining a private space', async () => {
      await expectForbidden([channel({ private: true })], user(), update({ $push: { directMembers: ME } }))
    })

    it('lets a member leave', async () => {
      const stored = [channel({ members: [OWNER, ME], directMembers: [OWNER, ME], private: true })]
      await expectAllowed(stored, user(), update({ $pull: { directMembers: ME } }))
    })

    it('lets a member of a space without a type invite others', async () => {
      const stored = [channel({ members: [OWNER, ME], directMembers: [OWNER, ME] })]
      await expectAllowed(stored, user(), update({ $push: { directMembers: { $each: [B, C], $position: 0 } } }))
      await expectAllowed(stored, user(), update({ directMembers: [OWNER, ME, C] }))
    })

    it('rejects an invite by somebody who is not a member', async () => {
      await expectForbidden([channel()], user(), update({ $push: { directMembers: C } }))
    })

    it('rejects an invite by a member of a space with a type', async () => {
      await expectForbidden([project()], user(), update({ $push: { directMembers: C } }, PROJECT))
    })

    it('rejects removing somebody else', async () => {
      const stored = [channel({ members: [OWNER, ME, B], directMembers: [OWNER, ME, B] })]
      await expectForbidden(stored, user(), update({ $pull: { directMembers: B } }))
      await expectForbidden(stored, user(), update({ directMembers: [OWNER, ME] }))
      await expectForbidden(stored, user(), update({ $pull: { directMembers: { $in: [ME, B] } } }))
    })

    it('lets the creator and maintainers remove members', async () => {
      const stored = [channel({ members: [OWNER, ME, B], directMembers: [OWNER, ME, B], createdBy: MY_SOCIAL })]
      await expectAllowed(stored, user(), update({ $pull: { directMembers: B } }))
      await expectAllowed([channel()], sessionCtx(AccountRole.Maintainer), update({ $pull: { directMembers: B } }))
    })

    it('checks members written together with settings', async () => {
      await expectForbidden([channel()], user(), update({ directMembers: [OWNER, B, ME], name: 'renamed' }))
    })
  })

  describe('private spaces only managers invite to', () => {
    const priv = (data: Partial<Space> = {}): Doc =>
      channel({ private: true, members: [OWNER, ME, B], directMembers: [OWNER, ME, B], ...data })
    const maintainer = (): MeasureContext<SessionData> => sessionCtx(AccountRole.Maintainer)
    const invite = update({ $push: { directMembers: C } })

    it('rejects an invite by a member', async () => {
      await expectForbidden([priv()], user(), invite)
      await expectForbidden([priv()], user(), update({ directMembers: [OWNER, ME, B, C] }))
    })

    it('lets owners and maintainers invite', async () => {
      await expectAllowed([priv({ owners: [OWNER, ME] })], user(), invite)
      await expectAllowed([priv()], maintainer(), invite)
    })

    it('gives the creator rights only while there are no owners', async () => {
      await expectForbidden([priv({ createdBy: MY_SOCIAL })], user(), invite)
      await expectForbidden([priv({ createdBy: MY_SOCIAL })], user(), update({ $pull: { directMembers: B } }))
      await expectAllowed([priv({ createdBy: MY_SOCIAL, owners: [] })], user(), invite)
    })

    it('lets a member leave', async () => {
      await expectAllowed([priv()], user(), update({ $pull: { directMembers: ME } }))
    })

    it('lets an owner hand the space over to a new member at once', async () => {
      // `{ owners, $push: { members } }` of the client, as SpaceMembershipMiddleware passes it down.
      const tx = update({ owners: [C], directMembers: [C, OWNER, ME, B] })
      await expectAllowed([priv({ owners: [ME] })], user(), tx)
    })

    it('gives nothing to the creator who left', async () => {
      const stored = [priv({ createdBy: MY_SOCIAL, owners: [], members: [B], directMembers: [B] })]
      await expectForbidden(stored, user(), invite)
      await expectForbidden(stored, user(), update({ $push: { directMembers: ME } }))
      await expectForbidden(stored, user(), update({ owners: [ME] }))
      await expectAllowed(stored, maintainer(), update({ owners: [B] }))
    })

    it('is made private only with an owner among the members', async () => {
      const left = [channel({ owners: [ME], members: [B], directMembers: [B] })]
      await expectForbidden(left, user(), update({ private: true }))
      await expectAllowed(left, user(), update({ private: true, owners: [B] }))
      await expectAllowed(left, user(), update({ private: true, directMembers: [B, ME] }))
      await expectAllowed(left, user(), update({ private: false }))
      const joined = [channel({ owners: [ME], members: [ME, B], directMembers: [ME, B] })]
      await expectAllowed(joined, user(), update({ private: true }))
    })

    it('lets the last owner make the space public and leave', async () => {
      await expectAllowed([priv({ owners: [ME] })], user(), update({ private: false, directMembers: [OWNER, B] }))
    })

    it('keeps the last owner', async () => {
      const stored = [priv({ owners: [ME] })]
      await expectForbidden(stored, user(), update({ $pull: { directMembers: ME } }))
      await expectForbidden(stored, user(), update({ owners: [] }))
      await expectForbidden(stored, user(), update({ $pull: { owners: ME } }))
      await expectForbidden(stored, maintainer(), update({ $pull: { directMembers: ME, owners: ME } }))
      // Somebody who is not a member does not count.
      await expectForbidden(stored, user(), update({ owners: [C] }))
      await expectAllowed(stored, user(), update({ owners: [B] }))
    })

    it('lets one of several owners leave', async () => {
      const stored = [priv({ owners: [OWNER, ME] })]
      await expectAllowed(stored, user(), update({ $pull: { directMembers: ME, owners: ME } }))
    })

    it('counts an owner who is a member through a group', async () => {
      const stored = [priv({ owners: [OWNER, ME], directMembers: [ME, B] })]
      await expectAllowed(stored, user(), update({ $pull: { directMembers: ME, owners: ME } }))
    })

    it('does not block a space whose owners are gone', async () => {
      const stored = [priv({ owners: [C] })]
      await expectAllowed(stored, maintainer(), update({ $pull: { directMembers: B } }))
      await expectAllowed(stored, user(), update({ $pull: { directMembers: ME } }))
    })
  })

  describe('roles of the space type', () => {
    it('UpdateSpace allows settings, not archiving', async () => {
      const stored = [project({ [EDITOR_ROLE]: [ME] })]
      await expectAllowed(stored, user(), update({ name: 'renamed', private: true }, PROJECT))
      await expectForbidden(stored, user(), update({ archived: true }, PROJECT))
    })

    it('ArchiveSpace allows archiving, not settings', async () => {
      const stored = [project({ [ARCHIVER_ROLE]: [ME] })]
      await expectAllowed(stored, user(), update({ archived: true }, PROJECT))
      await expectForbidden(stored, user(), update({ name: 'renamed' }, PROJECT))
      await expectForbidden(stored, user(), update({ archived: true, name: 'renamed' }, PROJECT))
    })

    it('a role assigned to somebody else gives nothing', async () => {
      await expectForbidden([project({ [EDITOR_ROLE]: [B] })], user(), update({ name: 'renamed' }, PROJECT))
    })

    it('the admin of all spaces changes, archives and removes any space', async () => {
      const stored = [channel(), allSpaces([ME])]
      await expectAllowed(stored, user(), update({ name: 'renamed', archived: true }))
      await expectAllowed(stored, user(), factory.createTxRemoveDoc(CHANNEL, core.space.Space, SPACE_ID))
    })

    it('the assignment of roles is a setting', async () => {
      const mixin = factory.createTxMixin(SPACE_ID, PROJECT, core.space.Space, PROJECT_MIXIN, {
        [EDITOR_ROLE]: [ME]
      })
      await expectForbidden([project()], user(), mixin)
      await expectAllowed([project({ [EDITOR_ROLE]: [ME] })], user(), mixin)
    })
  })

  describe('removal', () => {
    it('rejects a member and a role with UpdateSpace', async () => {
      const remove = factory.createTxRemoveDoc(PROJECT, core.space.Space, SPACE_ID)
      await expectForbidden([project()], user(), remove)
      await expectForbidden([project({ [EDITOR_ROLE]: [ME] })], user(), remove)
    })

    it('allows the owner of the space', async () => {
      const remove = factory.createTxRemoveDoc(CHANNEL, core.space.Space, SPACE_ID)
      await expectAllowed([channel({ owners: [ME] })], user(), remove)
    })
  })

  describe('modes', () => {
    it('log: passes a violation', async () => {
      const { middleware, sent } = await setup([channel()], 'log')
      await middleware.tx(user(), [update({ name: 'renamed' })])
      expect(sent).toHaveLength(1)
    })

    it('off: checks nothing', async () => {
      const { middleware, sent } = await setup([], 'off')
      await middleware.tx(user(), [update({ name: 'renamed' })])
      expect(sent).toHaveLength(1)
    })

    it('reads the mode, enforce by default', () => {
      expect(getSpaceSettingsMode(undefined)).toBe('enforce')
      expect(getSpaceSettingsMode('something')).toBe('enforce')
      expect(getSpaceSettingsMode('log')).toBe('log')
      expect(getSpaceSettingsMode('off')).toBe('off')
    })
  })

  describe('permissions disabled in the workspace settings', () => {
    const configuration = (enabled: boolean): Doc => {
      const doc: Record<string, unknown> = {
        _id: setting.ids.DisablePermissionsConfiguration,
        _class: core.class.Configuration,
        enabled
      }
      return doc as unknown as Doc
    }

    it('checks nothing while permissions are disabled', async () => {
      await expectAllowed([channel(), configuration(true)], user(), update({ name: 'renamed' }))
    })

    it('checks spaces while the switch is off', async () => {
      await expectForbidden([channel(), configuration(false)], user(), update({ name: 'renamed' }))
    })

    it('reads the switch again after it is changed', async () => {
      const stored = [channel(), configuration(true)]
      const { middleware, sent } = await setup(stored)
      await middleware.tx(user(), [update({ name: 'renamed' })])
      expect(sent).toHaveLength(1)

      ;(stored[1] as unknown as Record<string, unknown>).enabled = false
      const toggle = factory.createTxUpdateDoc(
        core.class.Configuration,
        core.space.Workspace,
        setting.ids.DisablePermissionsConfiguration,
        { enabled: false }
      )
      await middleware.tx(sessionCtx(AccountRole.Owner), [toggle])
      await expect(middleware.tx(user(), [update({ name: 'renamed again' })])).rejects.toThrow()
    })
  })
})
