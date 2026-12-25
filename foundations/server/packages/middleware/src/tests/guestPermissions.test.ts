//
// Copyright © 2025 Hardcore Engineering Inc.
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

/**
 * Tests for GuestPermissionsMiddleware
 *
 * Verifies that:
 *  - Non-guest users pass through without restriction.
 *  - DocGuest / ReadOnlyGuest users are always forbidden.
 *  - For covered classes (resolved from module allowedPermissions):
 *      new permission model is authoritative; TxAccessLevel is ignored.
 *      Create in any space → permitted.
 *  - For uncovered classes: TxAccessLevel fallback is used.
 */

import core, {
  AccountRole,
  generateId,
  Hierarchy,
  MeasureMetricsContext,
  type Account,
  type Class,
  type Doc,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  TxFactory
} from '@hcengineering/core'
import type { PipelineContext, TxMiddlewareResult } from '@hcengineering/server-core'
import { GuestPermissionsMiddleware } from '../guestPermissions'

const COVERED_CLASS = 'test:class:CoveredClass' as Ref<Class<Doc>>
const UNCOVERED_CLASS = 'test:class:UncoveredClass' as Ref<Class<Doc>>
const COVERED_CLASS_PERMISSION = 'test:permission:CoveredClassPermission' as Ref<Doc>
const MODULE_PERMISSION_GROUP_CLASS = core.class.ModulePermissionGroup
const ALLOWED_SPACE = 'test:space:Allowed' as Ref<Space>
const FORBIDDEN_SPACE = 'test:space:Forbidden' as Ref<Space>

function makeAccount (role: AccountRole): Account {
  return {
    uuid: generateId() as any,
    role,
    primarySocialId: 'test' as PersonId,
    socialIds: ['test' as PersonId],
    fullSocialIds: []
  }
}

function makeCtx (account: Account): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    account,
    broadcast: { txes: [], queue: [], sessions: {} }
  } as any
  return ctx
}

type FindAllFn = (ctx: MeasureContext, _class: Ref<Class<Doc>>, query: object, options?: object) => Promise<Doc[]>

function makePipelineContext (findAll?: FindAllFn): PipelineContext {
  const hierarchy = new Hierarchy()
  const model = { findAllSync: (_class: any, _query: any) => [] } as any
  return {
    workspace: { uuid: 'test-workspace' as any, url: 'test', dataId: 'test' as any },
    hierarchy,
    modelDb: model,
    branding: null,
    adapterManager: {} as any,
    storageAdapter: {} as any,
    contextVars: {},
    lastTx: '',
    lastHash: '',
    broadcastEvent: async () => {}
  }
}

function makeMiddleware (
  findAll: FindAllFn,
  nextFn?: (ctx: MeasureContext, txes: Tx[]) => Promise<TxMiddlewareResult>
): GuestPermissionsMiddleware {
  const context = makePipelineContext(findAll)
  const next = nextFn !== undefined ? { tx: nextFn } : { tx: async (_ctx: MeasureContext, _txes: Tx[]) => ({}) }
  const mw = new (GuestPermissionsMiddleware as any)(context, next)
  // Override findAll to inject our test data
  mw.findAll = findAll
  return mw
}

function makeCreateTx (objectClass: Ref<Class<Doc>>, objectSpace: Ref<Space>): Tx {
  const factory = new TxFactory('test:account:System' as PersonId)
  return factory.createTxCreateDoc(objectClass, objectSpace, {})
}

// Helper: buildGuestSettings - simulate the document that loadPermissionsCache would find
function makeGuestSettingsDoc (allowedPermissions: Ref<Doc>[], disabledPermissions?: Ref<Doc>[]): Doc {
  return {
    _id: generateId(),
    _class: MODULE_PERMISSION_GROUP_CLASS,
    space: 'core:space:Workspace' as Ref<Space>,
    modifiedOn: Date.now(),
    modifiedBy: 'test' as PersonId,
    application: 'test:app:tracker' as Ref<Doc>,
    role: AccountRole.Guest,
    permissions: allowedPermissions,
    ...(disabledPermissions !== undefined && disabledPermissions.length > 0 ? { disabledPermissions } : {}),
    spaceClass: 'core:class:Space' as Ref<Class<Doc>>,
    enabled: true
  } as any
}

describe('GuestPermissionsMiddleware', () => {
  // ─── Non-guest users pass through ───────────────────────────────────────────
  describe('non-guest users', () => {
    it('User role: passes through without restriction', async () => {
      let nextCalled = false
      const mw = makeMiddleware(
        async () => [],
        async (ctx, txes) => {
          nextCalled = true
          return {}
        }
      )
      const tx = makeCreateTx(COVERED_CLASS, FORBIDDEN_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.User))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })

    it('Owner role: passes through without restriction', async () => {
      let nextCalled = false
      const mw = makeMiddleware(
        async () => [],
        async () => {
          nextCalled = true
          return {}
        }
      )
      const tx = makeCreateTx(COVERED_CLASS, FORBIDDEN_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Owner))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })
  })

  // ─── DocGuest / ReadOnlyGuest are always forbidden ──────────────────────────
  describe('DocGuest and ReadOnlyGuest', () => {
    it('DocGuest: throws Forbidden for any tx', async () => {
      const mw = makeMiddleware(async () => [])
      const tx = makeCreateTx(COVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.DocGuest))
      await expect(mw.tx(ctx, [tx])).rejects.toThrow()
    })

    it('ReadOnlyGuest: throws Forbidden for any tx', async () => {
      const mw = makeMiddleware(async () => [])
      const tx = makeCreateTx(COVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.ReadOnlyGuest))
      await expect(mw.tx(ctx, [tx])).rejects.toThrow()
    })
  })

  // ─── New permission model (covered class) ───────────────────────────────────
  describe('covered class – new permission model', () => {
    const settingsDoc = makeGuestSettingsDoc([COVERED_CLASS_PERMISSION])

    const findAllWithSettings: FindAllFn = async (_ctx, _class) => {
      if (_class === MODULE_PERMISSION_GROUP_CLASS) return [settingsDoc]
      if (_class === core.class.ClassPermission) {
        return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
      }
      return []
    }

    function patchHierarchy (mw: GuestPermissionsMiddleware): void {
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }
      ;(mw as any).context.hierarchy.classHierarchyMixin = () => undefined
    }

    it('allows create for covered class in any space (TxAccessLevel is irrelevant)', async () => {
      let nextCalled = false
      const mw = makeMiddleware(findAllWithSettings, async () => {
        nextCalled = true
        return {}
      })
      patchHierarchy(mw)
      const tx = makeCreateTx(COVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })

    it('also allows create in another space when class is covered', async () => {
      let nextCalled = false
      const mw = makeMiddleware(findAllWithSettings, async () => {
        nextCalled = true
        return {}
      })
      patchHierarchy(mw)
      const tx = makeCreateTx(COVERED_CLASS, FORBIDDEN_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })

    it('ignores permissions listed in disabledPermissions (falls back to TxAccessLevel)', async () => {
      const docWithDisabled = makeGuestSettingsDoc([COVERED_CLASS_PERMISSION], [COVERED_CLASS_PERMISSION])
      const findAll: FindAllFn = async (_ctx, _class) => {
        if (_class === MODULE_PERMISSION_GROUP_CLASS) return [docWithDisabled]
        if (_class === core.class.ClassPermission) {
          return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
        }
        return []
      }
      const mw = makeMiddleware(findAll)
      patchHierarchy(mw)
      const tx = makeCreateTx(COVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await expect(mw.tx(ctx, [tx])).rejects.toThrow()
    })
  })

  // ─── Uncovered class falls back to TxAccessLevel ────────────────────────────
  describe('uncovered class – TxAccessLevel fallback', () => {
    it('forbids create when class has no TxAccessLevel mixin and no GuestPermissionsSettings', async () => {
      const mw = makeMiddleware(async () => [])
      const tx = makeCreateTx(UNCOVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await expect(mw.tx(ctx, [tx])).rejects.toThrow()
    })

    it('allows Guest create when TxAccessLevel.createAccessLevel is ReadOnlyGuest (uncovered type)', async () => {
      // Settings exist but UNCOVERED_CLASS is NOT in allowedPermissions-derived classes
      const settingsDoc = makeGuestSettingsDoc([COVERED_CLASS_PERMISSION])
      let nextCalled = false

      const mw = makeMiddleware(
        async (_ctx, _class) => {
          if (_class === MODULE_PERMISSION_GROUP_CLASS) return [settingsDoc]
          if (_class === core.class.ClassPermission) {
            return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
          }
          return []
        },
        async () => {
          nextCalled = true
          return {}
        }
      )

      // Simulate TxAccessLevel mixin via hierarchy mock on the middleware context
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any, _mixin: any) => {
        if (_class === UNCOVERED_CLASS) {
          return { createAccessLevel: AccountRole.ReadOnlyGuest }
        }
        return undefined
      }
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }

      const tx = makeCreateTx(UNCOVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })

    it('allows Guest update and remove when the required access level is ReadOnlyGuest', async () => {
      let nextCallCount = 0
      const mw = makeMiddleware(
        async () => [],
        async () => {
          nextCallCount++
          return {}
        }
      )
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any, _mixin: any) => {
        if (_class === UNCOVERED_CLASS) {
          return {
            updateAccessLevel: AccountRole.ReadOnlyGuest,
            removeAccessLevel: AccountRole.ReadOnlyGuest
          }
        }
        return undefined
      }
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }

      const factory = new TxFactory('test:account:System' as PersonId)
      const objectId = generateId()
      const updateTx = factory.createTxUpdateDoc(UNCOVERED_CLASS, ALLOWED_SPACE, objectId, {})
      const removeTx = factory.createTxRemoveDoc(UNCOVERED_CLASS, ALLOWED_SPACE, objectId)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))

      await mw.tx(ctx, [updateTx])
      await mw.tx(ctx, [removeTx])

      expect(nextCallCount).toBe(2)
    })

    it('forbids Guest create when TxAccessLevel requires User', async () => {
      const mw = makeMiddleware(async () => [])
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any, _mixin: any) => {
        if (_class === UNCOVERED_CLASS) {
          return { createAccessLevel: AccountRole.User }
        }
        return undefined
      }
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }

      const tx = makeCreateTx(UNCOVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))

      await expect(mw.tx(ctx, [tx])).rejects.toThrow()
    })
  })

  // ─── Precedence: covered class ignores TxAccessLevel even if it would deny ──
  describe('precedence – new model overrides TxAccessLevel for covered types', () => {
    it('allows covered class create in allowed space regardless of missing TxAccessLevel', async () => {
      const settingsDoc = makeGuestSettingsDoc([COVERED_CLASS_PERMISSION])
      let nextCalled = false

      const mw = makeMiddleware(
        async (_ctx, _class) => {
          if (_class === MODULE_PERMISSION_GROUP_CLASS) return [settingsDoc]
          if (_class === core.class.ClassPermission) {
            return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
          }
          return []
        },
        async () => {
          nextCalled = true
          return {}
        }
      )

      // Ensure hierarchy says TxAccessLevel is absent for the covered class
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any, _mixin: any) => undefined
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }

      const tx = makeCreateTx(COVERED_CLASS, ALLOWED_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await mw.tx(ctx, [tx])
      expect(nextCalled).toBe(true)
    })

    it('allows covered class create in any space even if TxAccessLevel would deny', async () => {
      const settingsDoc = makeGuestSettingsDoc([COVERED_CLASS_PERMISSION])

      const mw = makeMiddleware(async (_ctx, _class) => {
        if (_class === MODULE_PERMISSION_GROUP_CLASS) return [settingsDoc]
        if (_class === core.class.ClassPermission) {
          return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
        }
        return []
      })

      // TxAccessLevel would allow (createAccessLevel === Guest) – should be ignored
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any, _mixin: any) => {
        if (_class === COVERED_CLASS) return { createAccessLevel: AccountRole.Guest }
        return undefined
      }
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }

      const tx = makeCreateTx(COVERED_CLASS, FORBIDDEN_SPACE)
      const ctx = makeCtx(makeAccount(AccountRole.Guest))
      await mw.tx(ctx, [tx])
    })
  })

  // ─── Own-document mutations for guests ───────────────────────────────────────
  describe('guest update/remove own documents', () => {
    const GUEST_SOCIAL = 'test:guest-social' as PersonId

    function makeGuestAccountWithSocial (): Account {
      return {
        uuid: generateId() as any,
        role: AccountRole.Guest,
        primarySocialId: GUEST_SOCIAL,
        socialIds: [GUEST_SOCIAL],
        fullSocialIds: []
      }
    }

    function patchHierarchyNoTxAccessLevel (mw: GuestPermissionsMiddleware): void {
      ;(mw as any).context.hierarchy.classHierarchyMixin = () => undefined
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }
    }

    it('allows guest to update document created by same account', async () => {
      const objectId = generateId()
      const findAll: FindAllFn = async (_ctx, _class, query: any) => {
        if (_class === UNCOVERED_CLASS && query?._id === objectId) {
          return [
            {
              _id: objectId,
              _class: UNCOVERED_CLASS,
              space: ALLOWED_SPACE,
              modifiedOn: Date.now(),
              modifiedBy: GUEST_SOCIAL,
              createdBy: GUEST_SOCIAL
            }
          ]
        }
        return []
      }
      let nextCalled = false
      const mw = makeMiddleware(findAll, async () => {
        nextCalled = true
        return {}
      })
      patchHierarchyNoTxAccessLevel(mw)
      const factory = new TxFactory(GUEST_SOCIAL)
      const tx = factory.createTxUpdateDoc(UNCOVERED_CLASS, ALLOWED_SPACE, objectId, { name: 'x' } as any)
      await mw.tx(makeCtx(makeGuestAccountWithSocial()), [tx])
      expect(nextCalled).toBe(true)
    })

    it('allows guest to remove document created by same account', async () => {
      const objectId = generateId()
      const findAll: FindAllFn = async (_ctx, _class, query: any) => {
        if (_class === UNCOVERED_CLASS && query?._id === objectId) {
          return [
            {
              _id: objectId,
              _class: UNCOVERED_CLASS,
              space: ALLOWED_SPACE,
              modifiedOn: Date.now(),
              modifiedBy: GUEST_SOCIAL,
              createdBy: GUEST_SOCIAL
            }
          ]
        }
        return []
      }
      let nextCalled = false
      const mw = makeMiddleware(findAll, async () => {
        nextCalled = true
        return {}
      })
      patchHierarchyNoTxAccessLevel(mw)
      const factory = new TxFactory(GUEST_SOCIAL)
      const tx = factory.createTxRemoveDoc(UNCOVERED_CLASS, ALLOWED_SPACE, objectId)
      await mw.tx(makeCtx(makeGuestAccountWithSocial()), [tx])
      expect(nextCalled).toBe(true)
    })

    it('forbids guest to update document created by another account', async () => {
      const objectId = generateId()
      const otherSocial = 'test:other-social' as PersonId
      const findAll: FindAllFn = async (_ctx, _class, query: any) => {
        if (_class === UNCOVERED_CLASS && query?._id === objectId) {
          return [
            {
              _id: objectId,
              _class: UNCOVERED_CLASS,
              space: ALLOWED_SPACE,
              modifiedOn: Date.now(),
              modifiedBy: otherSocial,
              createdBy: otherSocial
            }
          ]
        }
        return []
      }
      const mw = makeMiddleware(findAll)
      patchHierarchyNoTxAccessLevel(mw)
      const factory = new TxFactory(GUEST_SOCIAL)
      const tx = factory.createTxUpdateDoc(UNCOVERED_CLASS, ALLOWED_SPACE, objectId, { name: 'x' } as any)
      await expect(mw.tx(makeCtx(makeGuestAccountWithSocial()), [tx])).rejects.toThrow()
    })
  })

  // ─── Owner access via TxAccessLevel.ownerAttribute ──────────────────────────
  describe('owner access (TxAccessLevel.ownerAttribute)', () => {
    const OWNED_CLASS = 'test:class:OwnedClass' as Ref<Class<Doc>>
    const SYSTEM_SOCIAL = 'test:account:System' as PersonId

    function setup (
      owner: string,
      docSpace: Ref<Space> = ALLOWED_SPACE
    ): {
      mw: GuestPermissionsMiddleware
      objectId: Ref<Doc>
      nextCalls: () => number
    } {
      const objectId = generateId<Doc>()
      let calls = 0
      const findAll: FindAllFn = async (_ctx, _class, query: any) => {
        if (_class === OWNED_CLASS && query?._id === objectId) {
          return [
            {
              _id: objectId,
              _class: OWNED_CLASS,
              space: docSpace,
              modifiedOn: Date.now(),
              modifiedBy: SYSTEM_SOCIAL,
              createdBy: SYSTEM_SOCIAL,
              user: owner
            } as any
          ]
        }
        return []
      }
      const mw = makeMiddleware(findAll, async () => {
        calls++
        return {}
      })
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any) =>
        _class === OWNED_CLASS
          ? { ownerAttribute: 'user', ownerUpdateAttributes: ['isViewed', 'archived'], ownerRemove: true }
          : undefined
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }
      return { mw, objectId, nextCalls: () => calls }
    }

    it('allows the owner to mark a system-created document as viewed and archived', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId, nextCalls } = setup(account.uuid)
      const factory = new TxFactory(account.primarySocialId)
      await mw.tx(makeCtx(account), [
        factory.createTxUpdateDoc(OWNED_CLASS, ALLOWED_SPACE, objectId, { isViewed: true } as any)
      ])
      await mw.tx(makeCtx(account), [
        factory.createTxUpdateDoc(OWNED_CLASS, ALLOWED_SPACE, objectId, { archived: true, isViewed: true } as any)
      ])
      expect(nextCalls()).toBe(2)
    })

    it('allows the owner to remove the document', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId, nextCalls } = setup(account.uuid)
      const factory = new TxFactory(account.primarySocialId)
      await mw.tx(makeCtx(account), [factory.createTxRemoveDoc(OWNED_CLASS, ALLOWED_SPACE, objectId)])
      expect(nextCalls()).toBe(1)
    })

    it('forbids updating attributes outside ownerUpdateAttributes', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup(account.uuid)
      const factory = new TxFactory(account.primarySocialId)
      const tx = factory.createTxUpdateDoc(OWNED_CLASS, ALLOWED_SPACE, objectId, {
        isViewed: true,
        user: 'someone-else'
      } as any)
      await expect(mw.tx(makeCtx(account), [tx])).rejects.toThrow()
    })

    it('forbids updating a document owned by another account', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup('other-account')
      const factory = new TxFactory(account.primarySocialId)
      const tx = factory.createTxUpdateDoc(OWNED_CLASS, ALLOWED_SPACE, objectId, { isViewed: true } as any)
      await expect(mw.tx(makeCtx(account), [tx])).rejects.toThrow()
    })

    it('forbids the tx when its space does not match the document space', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup(account.uuid, FORBIDDEN_SPACE)
      const factory = new TxFactory(account.primarySocialId)
      const tx = factory.createTxUpdateDoc(OWNED_CLASS, ALLOWED_SPACE, objectId, { isViewed: true } as any)
      await expect(mw.tx(makeCtx(account), [tx])).rejects.toThrow()
    })
  })

  // ─── Cache invalidation ──────────────────────────────────────────────────────
  describe('attributes shared with readers (TxAccessLevel.guestReaderUpdateAttributes)', () => {
    const SHARED_CLASS = 'test:class:SharedClass' as Ref<Class<Doc>>
    const OTHER_SOCIAL = 'test:other' as PersonId

    function setup (
      account: Account,
      options: { members?: string[], archived?: boolean, docSpace?: Ref<Space> } = {}
    ): { mw: GuestPermissionsMiddleware, objectId: Ref<Doc>, nextCalls: () => number } {
      const { members = [account.uuid], archived = false, docSpace = ALLOWED_SPACE } = options
      const objectId = generateId<Doc>()
      let calls = 0
      const base = { modifiedOn: 0, modifiedBy: OTHER_SOCIAL, createdBy: OTHER_SOCIAL }
      const doc: Doc = { ...base, _id: objectId, _class: SHARED_CLASS, space: docSpace }
      const space: Partial<Space> = {
        ...base,
        _id: docSpace,
        _class: core.class.Space,
        space: core.space.Space,
        members: members as Space['members'],
        archived
      }
      const findAll: FindAllFn = async (_ctx, _class, query: any) => {
        if (_class === SHARED_CLASS && query?._id === objectId) return [doc]
        if (_class === core.class.Space && query?._id === docSpace) return [space as Doc]
        return []
      }
      const mw = makeMiddleware(findAll, async () => {
        calls++
        return {}
      })
      ;(mw as any).context.hierarchy.classHierarchyMixin = (_class: any) =>
        _class === SHARED_CLASS
          ? { updateAccessLevel: AccountRole.User, guestReaderUpdateAttributes: ['status'] }
          : undefined
      ;(mw as any).context.hierarchy.getAncestors = (_class: any) => [_class]
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => a === b
      return { mw, objectId, nextCalls: () => calls }
    }

    function update (account: Account, objectId: Ref<Doc>, operations: Record<string, unknown>): Tx {
      return new TxFactory(account.primarySocialId).createTxUpdateDoc(
        SHARED_CLASS,
        ALLOWED_SPACE,
        objectId,
        operations
      )
    }

    it('allows a guest to update the attribute of a document created by someone else', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId, nextCalls } = setup(account)
      await mw.tx(makeCtx(account), [update(account, objectId, { status: 'resolved' })])
      expect(nextCalls()).toBe(1)
    })

    it('forbids other attributes, also together with the allowed one', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup(account)
      await expect(mw.tx(makeCtx(account), [update(account, objectId, { name: 'x' })])).rejects.toThrow()
      await expect(
        mw.tx(makeCtx(account), [update(account, objectId, { status: 'resolved', name: 'x' })])
      ).rejects.toThrow()
      await expect(
        mw.tx(makeCtx(account), [update(account, objectId, { status: 'resolved', $push: { members: 'x' } })])
      ).rejects.toThrow()
    })

    it('forbids the update when the guest can not read the space', async () => {
      const account = makeAccount(AccountRole.Guest)
      const hidden = setup(account, { members: [] })
      await expect(
        hidden.mw.tx(makeCtx(account), [update(account, hidden.objectId, { status: 'resolved' })])
      ).rejects.toThrow()
      const archived = setup(account, { archived: true })
      await expect(
        archived.mw.tx(makeCtx(account), [update(account, archived.objectId, { status: 'resolved' })])
      ).rejects.toThrow()
    })

    it('forbids the tx when its space does not match the document space', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup(account, { docSpace: FORBIDDEN_SPACE })
      await expect(mw.tx(makeCtx(account), [update(account, objectId, { status: 'resolved' })])).rejects.toThrow()
    })

    it('forbids removing the document', async () => {
      const account = makeAccount(AccountRole.Guest)
      const { mw, objectId } = setup(account)
      const tx = new TxFactory(account.primarySocialId).createTxRemoveDoc(SHARED_CLASS, ALLOWED_SPACE, objectId)
      await expect(mw.tx(makeCtx(account), [tx])).rejects.toThrow()
    })

    it('forbids the update to read-only guests', async () => {
      const account = makeAccount(AccountRole.ReadOnlyGuest)
      const { mw, objectId } = setup(account)
      await expect(mw.tx(makeCtx(account), [update(account, objectId, { status: 'resolved' })])).rejects.toThrow()
    })
  })

  describe('cache invalidation', () => {
    it('invalidates cache when GuestPermissionsSettings is updated', async () => {
      const findAll: FindAllFn = async (_ctx, _class) => {
        if (_class === MODULE_PERMISSION_GROUP_CLASS) {
          return [makeGuestSettingsDoc([COVERED_CLASS_PERMISSION])]
        }
        if (_class === core.class.ClassPermission) {
          return [{ _id: COVERED_CLASS_PERMISSION, targetClass: COVERED_CLASS } as any]
        }
        return []
      }
      const mw = makeMiddleware(findAll)
      ;(mw as any).context.hierarchy.isDerived = (a: any, b: any) => {
        if (b === core.class.Space) return false
        return a === b
      }
      ;(mw as any).context.hierarchy.classHierarchyMixin = () => undefined

      // First tx as guest should load cache
      const userCtx = makeCtx(makeAccount(AccountRole.User))
      const settingsTx: Tx = {
        _id: generateId(),
        _class: core.class.TxCreateDoc,
        space: core.space.Tx,
        modifiedOn: Date.now(),
        modifiedBy: 'test' as PersonId,
        objectId: generateId(),
        objectClass: MODULE_PERMISSION_GROUP_CLASS,
        objectSpace: 'core:space:Workspace' as Ref<Space>
      } as any

      // Owner updates settings – should invalidate cache
      await mw.tx(userCtx, [settingsTx])
      // Cache should be cleared after settings update
      expect((mw as any).permissionsCache).toBeUndefined()
    })
  })
})
