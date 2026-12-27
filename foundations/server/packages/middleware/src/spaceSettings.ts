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
  type DocumentQuery,
  type FindResult,
  hasAccountRole,
  type MeasureContext,
  type Permission,
  type Ref,
  type RolesAssignment,
  type SessionData,
  type Space,
  systemAccountUuid,
  toFindResult,
  type Tx,
  type TxApplyIf,
  type TxCUD,
  type TxMixin,
  TxProcessor,
  type TxUpdateDoc,
  type TypedSpace
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import setting from '@hcengineering/setting'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type ServerFindOptions,
  type TxMiddlewareResult
} from '@hcengineering/server-core'

import { applyArrayUpdate } from './objectAccess/state'
import { isManager } from './utils'

/**
 * `off`: nothing is checked; `log`: violations are only logged; `enforce`: violations are rejected.
 * @public
 */
export type SpaceSettingsMode = 'off' | 'log' | 'enforce'

/**
 * Set by `SPACE_SETTINGS_GUARD` for the whole installation, `enforce` by default. `log` and `off` are a fallback in
 * case the rule rejects a legitimate writer.
 */
export function getSpaceSettingsMode (value: string | undefined = process.env.SPACE_SETTINGS_GUARD): SpaceSettingsMode {
  return value === 'log' || value === 'off' ? value : 'enforce'
}

/**
 * The rule of who may change a space. A constant for now: when another class needs such a rule, it moves to a
 * class mixin and the middleware resolves it by the class of the document.
 */
const SPACE_POLICY = {
  /** Membership: join, leave and invite follow the common rules below. `members` is rewritten to `directMembers`. */
  membersFields: ['members', 'directMembers'],
  /** Counters every writer of the space increments in regular work, e.g. the issue number of a project. */
  counters: ['sequence'],
  /** A counter only grows, by a sane step: numbers given from it stay unique. */
  maxIncrement: 100_000,
  /**
   * Access administration of the workspace settings (Access control), available to workspace maintainers.
   * Binding groups is also checked by SpaceMembershipMiddleware.
   */
  maintainerFields: ['owners', 'groups', 'autoJoin', 'autoJoinForRoles'],
  /** Changed by the archive permission, independent of the update one. */
  archiveField: 'archived'
}

interface SpaceAccess {
  edit: boolean
  archive: boolean
  remove: boolean
}

/** Attributes written by an update: plain writes and the ones inside operators. Undefined when it can not be told. */
function getWrittenAttributes (ops: Record<string, unknown>): Map<string, Set<string>> | undefined {
  const result = new Map<string, Set<string>>()
  const add = (key: string, op: string): void => {
    const attribute = key.split('.')[0]
    const known = result.get(attribute) ?? new Set<string>()
    known.add(op)
    result.set(attribute, known)
  }
  for (const [key, value] of Object.entries(ops)) {
    if (!key.startsWith('$')) {
      add(key, 'set')
      continue
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    for (const attribute of Object.keys(value)) {
      add(attribute, key)
    }
  }
  return result
}

/**
 * Restricts changes of spaces (channels, projects, drives and any other class of spaces) for every account,
 * not only for guests. Mirrors `canEditSpace`, `canArchiveSpace`, `canAddMembers`, `canRemoveMembers` and
 * `canDeleteSpace` of the client (`view-resources/src/permissions.ts`).
 *
 * A space is changed by:
 * - workspace owners and the system;
 * - owners of the space (`Space.owners`; the creator is put there on creation), the creator of a space without
 *   owners, and every member of a space of a class with `core.mixin.MemberManagedSpace` (a direct message);
 * - accounts with a role of the space type giving `UpdateSpace` (`ArchiveSpace` to archive), and with the
 *   `UpdateObject` (`DeleteObject` to archive and to remove) permission of `core.space.Space`.
 *
 * Everybody else may only:
 * - increment the counters of the space;
 * - join a space that is not private and leave any space;
 * - invite others to a space without a space type it is a member of, except for private spaces of a class with
 *   `core.mixin.ManagerInvitedSpace` (a channel): only managers and maintainers invite there.
 * Workspace maintainers and the creator of the space may also remove members, and maintainers administrate the
 * access (owners, groups, auto join), as the workspace settings let them.
 *
 * A private space of a class with `core.mixin.ManagerInvitedSpace` also keeps an owner among its members, and its
 * creator has no rights of its own once the space has owners or once it left: the ownership can be handed over.
 * A space can be made private only while one of its owners is a member.
 *
 * Nothing is checked in a workspace where the owner disabled permissions in the workspace settings
 * (`setting.ids.DisablePermissionsConfiguration`): the client lets everybody change spaces there, and only
 * workspace owners change that switch (ConfigurationMiddleware).
 *
 * Must stay below SpaceMembershipMiddleware: it sees `members` already rewritten to `directMembers`.
 */
export class SpaceSettingsMiddleware extends BaseMiddleware implements Middleware {
  private constructor (
    context: PipelineContext,
    next: Middleware | undefined,
    private readonly mode: SpaceSettingsMode
  ) {
    super(context, next)
  }

  /** The cached "Disable permissions" switch of the workspace; undefined when it has to be read again. */
  private permissionsDisabled: Promise<boolean> | undefined

  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<SpaceSettingsMiddleware> {
    return new SpaceSettingsMiddleware(context, next, getSpaceSettingsMode())
  }

  static async createWithMode (
    mode: SpaceSettingsMode,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<SpaceSettingsMiddleware> {
    return new SpaceSettingsMiddleware(context, next, mode)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    if (this.mode !== 'off' && !this.hasFullAccess(ctx) && !(await this.arePermissionsDisabled(ctx))) {
      for (const tx of txes) {
        await this.processTx(ctx, tx)
      }
    }
    try {
      return await this.provideTx(ctx, txes)
    } finally {
      // Read again after the change is stored: a value read before it would be cached stale.
      if (txes.some((tx) => touchesConfiguration(tx))) this.permissionsDisabled = undefined
    }
  }

  override async handleBroadcast (ctx: MeasureContext<SessionData>): Promise<void> {
    // Changes made by triggers and other sessions of the workspace.
    if (ctx.contextData.broadcast.txes.some((tx) => touchesConfiguration(tx))) this.permissionsDisabled = undefined
    await this.next?.handleBroadcast(ctx)
  }

  private async arePermissionsDisabled (ctx: MeasureContext<SessionData>): Promise<boolean> {
    if (this.permissionsDisabled === undefined) {
      const query = { _id: setting.ids.DisablePermissionsConfiguration }
      const pending = this.findInternal(ctx, core.class.Configuration, query, { limit: 1 })
        .then((res) => res[0]?.enabled ?? false)
        .catch((err: unknown) => {
          // Fail closed: the rule stays on when the switch can not be read; it is read again by the next request.
          ctx.error('space-settings: failed to read the permissions configuration', { err })
          this.permissionsDisabled = undefined
          return false
        })
      this.permissionsDisabled = pending
    }
    return await this.permissionsDisabled
  }

  private hasFullAccess (ctx: MeasureContext<SessionData>): boolean {
    const data = ctx.contextData
    const account: Account | undefined = data?.account
    if (account === undefined) return true // internal call
    return (
      data.admin === true ||
      account.uuid === systemAccountUuid ||
      account.primarySocialId === core.account.System ||
      isManager(account, [])
    )
  }

  private async processTx (ctx: MeasureContext<SessionData>, tx: Tx): Promise<void> {
    if (tx._class === core.class.TxApplyIf) {
      for (const inner of (tx as TxApplyIf).txes) {
        await this.processTx(ctx, inner)
      }
      return
    }
    if (!TxProcessor.isExtendsCUD(tx._class)) return
    const cud = tx as TxCUD<Space>
    if (!this.context.hierarchy.isDerived(cud.objectClass, core.class.Space)) return

    if (cud._class === core.class.TxUpdateDoc) {
      await this.checkUpdate(ctx, cud as TxUpdateDoc<Space>)
    } else if (cud._class === core.class.TxMixin) {
      if (Object.keys((cud as TxMixin<Space, Space>).attributes ?? {}).length === 0) return
      const space = await this.findSpace(ctx, cud)
      if (space !== undefined && !(await this.getAccess(ctx, space)).edit) {
        this.deny(ctx, cud, 'mixin-requires-edit')
      }
    } else if (cud._class === core.class.TxRemoveDoc) {
      const space = await this.findSpace(ctx, cud)
      if (space !== undefined && !(await this.getAccess(ctx, space)).remove) {
        this.deny(ctx, cud, 'remove-requires-manage')
      }
    }
  }

  private async checkUpdate (ctx: MeasureContext<SessionData>, tx: TxUpdateDoc<Space>): Promise<void> {
    const ops = tx.operations as Record<string, unknown>
    const written = getWrittenAttributes(ops)
    if (written !== undefined) {
      for (const counter of SPACE_POLICY.counters) {
        const operators = written.get(counter)
        if (operators === undefined || operators.size !== 1 || !operators.has('$inc')) continue
        const step = (ops.$inc as Record<string, unknown>)[counter]
        if (typeof step === 'number' && Number.isInteger(step) && step > 0 && step <= SPACE_POLICY.maxIncrement) {
          written.delete(counter)
        }
      }
      // The regular work with a space does not need the stored document.
      if (written.size === 0) return
    }

    const space = await this.findSpace(ctx, tx)
    // Nothing to protect: the update of a missing space fails in the storage.
    if (space === undefined) return
    const account = ctx.contextData.account
    const access = await this.getAccess(ctx, space)
    if (written === undefined) {
      if (!access.edit) this.deny(ctx, tx, 'unknown-update-requires-edit')
      return
    }

    const members = SPACE_POLICY.membersFields.filter((it) => written.has(it))
    const maintainer = hasAccountRole(account, AccountRole.Maintainer)
    const settings = Array.from(written.keys()).filter(
      (it) => !SPACE_POLICY.membersFields.includes(it) && !(maintainer && SPACE_POLICY.maintainerFields.includes(it))
    )
    if (settings.includes(SPACE_POLICY.archiveField) && !access.archive) {
      this.deny(ctx, tx, 'archive-requires-permission')
    }
    const edited = settings.filter((it) => it !== SPACE_POLICY.archiveField)
    if (edited.length > 0 && !access.edit) {
      this.deny(ctx, tx, 'settings-require-edit', { attributes: edited })
    }
    if (members.length > 0) {
      this.checkMembers(ctx, tx, space, access, members)
    }
    if (members.length > 0 || written.has('owners') || written.has('private')) {
      this.checkOwnerRemains(ctx, tx, space, members)
    }
  }

  /** Everybody joins a public space and leaves; members invite; managers, maintainers and the creator remove. */
  private checkMembers (
    ctx: MeasureContext<SessionData>,
    tx: TxUpdateDoc<Space>,
    space: Space,
    access: SpaceAccess,
    fields: string[]
  ): void {
    const account = ctx.contextData.account
    const ops = tx.operations as Record<string, any>
    const self = account.uuid
    const before = new Set<AccountUuid>(space.directMembers ?? space.members ?? [])
    let after: AccountUuid[] = Array.from(before)
    for (const field of fields) {
      after = applyArrayUpdate(after, ops, field)
    }
    const next = new Set(after)
    const added = after.filter((it) => !before.has(it))
    const removed = Array.from(before).filter((it) => !next.has(it))

    const creator = space.createdBy !== undefined && (account.socialIds ?? []).includes(space.createdBy)
    const managerInvited = this.isManagerInvited(space)
    const canRemove = access.edit || hasAccountRole(account, AccountRole.Maintainer) || (creator && !managerInvited)
    if (canRemove) return

    if (removed.some((it) => it !== self)) this.deny(ctx, tx, 'members-removal-requires-manage')
    const isMember = (space.members ?? []).includes(self)
    const typed = this.context.hierarchy.isDerived(space._class, core.class.TypedSpace)
    if (added.some((it) => it !== self) && (typed || !isMember)) {
      this.deny(ctx, tx, 'invite-requires-membership')
    }
    if (added.some((it) => it !== self) && managerInvited) this.deny(ctx, tx, 'invite-requires-manage')
    if (added.includes(self) && space.private) this.deny(ctx, tx, 'join-private-space')
  }

  /** A private space of a class where only managers invite. */
  private isManagerInvited (space: Space, isPrivate: boolean = space.private): boolean {
    if (!isPrivate) return false
    const _class: Ref<Class<Doc>> = space._class
    const policy = this.context.hierarchy.classHierarchyMixin(_class, core.mixin.ManagerInvitedSpace)
    return policy?.invitedByManagers === true
  }

  /**
   * Rejects an update after which a private space has no owner among the members: nobody of them could invite others.
   * Only updates that take an owner away or make the space private are checked, a private space already left without
   * owners stays editable.
   */
  private checkOwnerRemains (
    ctx: MeasureContext<SessionData>,
    tx: TxUpdateDoc<Space>,
    space: Space,
    memberFields: string[]
  ): void {
    const ops = tx.operations as Record<string, any>
    const isPrivate = 'private' in ops ? ops.private === true : space.private
    if (!this.isManagerInvited(space, isPrivate)) return
    const ownersBefore = space.owners ?? []
    // Managed by the creator or, when it left, by workspace maintainers.
    if (ownersBefore.length === 0) return
    const directBefore = space.directMembers ?? space.members ?? []
    let directAfter: AccountUuid[] = directBefore
    for (const field of memberFields) {
      directAfter = applyArrayUpdate(directAfter, ops, field)
    }
    const ownersAfter: AccountUuid[] = applyArrayUpdate(ownersBefore, ops, 'owners')
    const direct = new Set(directAfter)
    const left = new Set(directBefore.filter((it) => !direct.has(it)))
    const madePrivate = !space.private
    if (!madePrivate && !ownersBefore.some((it) => left.has(it) || !ownersAfter.includes(it))) return

    // Members through groups stay members; the ones leaving in this update are not counted.
    const members = new Set([...(space.members ?? []).filter((it) => !left.has(it)), ...directAfter])
    if (!ownersAfter.some((it) => members.has(it))) this.deny(ctx, tx, 'owner-required')
  }

  private async getAccess (ctx: MeasureContext<SessionData>, space: Space): Promise<SpaceAccess> {
    const account = ctx.contextData.account
    if (this.isSpaceManager(space, account)) {
      return { edit: true, archive: true, remove: true }
    }
    const local = this.getRolePermissions(space, account)
    // Roles of the type of all spaces are assigned on `core.space.Space`.
    const root =
      space._id === core.space.Space
        ? space
        : (await this.findInternal(ctx, core.class.Space, { _id: core.space.Space }, { limit: 1 }))[0]
    const global = root !== undefined ? this.getRolePermissions(root, account) : new Set<Ref<Permission>>()
    return {
      edit: global.has(core.permission.UpdateObject) || local.has(core.permission.UpdateSpace),
      archive: global.has(core.permission.DeleteObject) || local.has(core.permission.ArchiveSpace),
      remove: global.has(core.permission.DeleteObject)
    }
  }

  /**
   * Mirrors `isSpaceOwner` of the client, except for the classes managed by members
   * (`core.mixin.MemberManagedSpace` in the model).
   */
  private isSpaceManager (space: Space, account: Account): boolean {
    const owners = space.owners ?? []
    if (isManager(account, owners)) return true
    const isMember = (space.members ?? []).includes(account.uuid)
    // Spaces created without owners (not every creator sets them) are managed by the creator; a private space only
    // managers invite to, while the creator is its member.
    if (owners.length === 0 && space.createdBy !== undefined && (account.socialIds ?? []).includes(space.createdBy)) {
      return isMember || !this.isManagerInvited(space)
    }
    if (!isMember) return false
    const _class: Ref<Class<Doc>> = space._class
    const policy = this.context.hierarchy.classHierarchyMixin(_class, core.mixin.MemberManagedSpace)
    return policy?.managedByMembers === true
  }

  /** Permissions of the roles of the space type the account is assigned to in the space. */
  private getRolePermissions (space: Space, account: Account): Set<Ref<Permission>> {
    const result = new Set<Ref<Permission>>()
    const hierarchy = this.context.hierarchy
    if (!hierarchy.isDerived(space._class, core.class.TypedSpace)) return result
    const type = this.context.modelDb.findAllSync(core.class.SpaceType, { _id: (space as TypedSpace).type })[0]
    if (type === undefined) return result
    const assignment = hierarchy.as(space, type.targetClass) as unknown as RolesAssignment
    for (const role of this.context.modelDb.findAllSync(core.class.Role, { attachedTo: type._id })) {
      if (!(assignment[role._id] ?? []).includes(account.uuid)) continue
      for (const permission of role.permissions) {
        result.add(permission)
      }
    }
    return result
  }

  private async findSpace (ctx: MeasureContext<SessionData>, tx: TxCUD<Space>): Promise<Space | undefined> {
    return (await this.findInternal(ctx, tx.objectClass, { _id: tx.objectId }, { limit: 1 }))[0]
  }

  /**
   * Reads the stored space as the server does, also one the account can not see: a hidden space is as protected
   * as a visible one.
   */
  private async findInternal<T extends Doc>(
    ctx: MeasureContext<SessionData>,
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: ServerFindOptions<T>
  ): Promise<FindResult<T>> {
    const data = ctx.contextData
    const previous = data?.isTriggerCtx
    if (data !== undefined) data.isTriggerCtx = true
    try {
      const target = this.context.derived ?? this.next
      if (target === undefined) return toFindResult([], 0)
      return await target.findAll(ctx, _class, query, options)
    } finally {
      if (data !== undefined) data.isTriggerCtx = previous
    }
  }

  private deny (
    ctx: MeasureContext<SessionData>,
    tx: TxCUD<Space>,
    reason: string,
    params: Record<string, unknown> = {}
  ): void {
    const enforced = this.mode === 'enforce'
    ctx.warn('space-settings: forbidden', {
      reason,
      enforced,
      account: ctx.contextData.account.uuid,
      role: ctx.contextData.account.role,
      service: ctx.contextData.service,
      txClass: tx._class,
      objectClass: tx.objectClass,
      space: tx.objectId,
      ...params
    })
    if (enforced) {
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    }
  }
}

function touchesConfiguration (tx: Tx): boolean {
  if (tx._class === core.class.TxApplyIf) return (tx as TxApplyIf).txes.some((it) => touchesConfiguration(it))
  if (!TxProcessor.isExtendsCUD(tx._class)) return false
  return (tx as TxCUD<Doc>).objectId === setting.ids.DisablePermissionsConfiguration
}
