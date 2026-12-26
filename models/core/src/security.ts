//
// Copyright © 2020, 2021 Anticrm Platform Contributors.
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
  DOMAIN_MODEL,
  DOMAIN_SPACE,
  DOMAIN_USER_GROUP,
  IndexKind,
  type ModulePermissionGroup,
  type AccountRole,
  type AccountUuid,
  type AnyAttribute,
  type AttributePermission,
  type Class,
  type ClassPermission,
  type GuestAssigneePolicy,
  type ManagerInvitedSpace,
  type MemberManagedSpace,
  type CollectionSize,
  type Doc,
  type Permission,
  type Ref,
  type Role,
  type RolesAssignment,
  type Space,
  type SpaceType,
  type SpaceTypeDescriptor,
  type Tx,
  type TxAccessLevel,
  type TypedSpace,
  type UserGroup,
  type InviteAccess
} from '@hcengineering/core'
import {
  ArrOf,
  Collection,
  Hidden,
  Index,
  Mixin,
  Model,
  Prop,
  TypeAccountUuid,
  TypeBoolean,
  TypeRecord,
  TypeRef,
  TypeString,
  UX
} from '@hcengineering/model'
import { getEmbeddedLabel, type Asset, type IntlString } from '@hcengineering/platform'
import core from './component'
import { TAttachedDoc, TClass, TDoc } from './core'
// S P A C E

@Model(core.class.Space, core.class.Doc, DOMAIN_SPACE)
@UX(core.string.Space, undefined, undefined, 'name')
export class TSpace extends TDoc implements Space {
  @Prop(TypeString(), core.string.Name)
  @Index(IndexKind.FullText)
    name!: string

  @Prop(TypeString(), core.string.Description)
  @Index(IndexKind.FullText)
    description!: string

  @Prop(TypeBoolean(), core.string.Private)
    private!: boolean

  @Prop(TypeBoolean(), core.string.Archived)
  @Index(IndexKind.Indexed)
    archived!: boolean

  @Prop(ArrOf(TypeAccountUuid()), core.string.Members)
  @Index(IndexKind.Indexed)
    members!: AccountUuid[]

  @Prop(ArrOf(TypeAccountUuid()), core.string.Owners)
    owners?: AccountUuid[]

  @Prop(TypeBoolean(), core.string.AutoJoin)
    autoJoin?: boolean

  @Prop(ArrOf(TypeString()), core.string.AutoJoinGuests)
    autoJoinForRoles?: AccountRole[]

  // Sources of `members`, kept in sync by the server; edited through the members UI, not as plain attributes.
  @Prop(ArrOf(TypeAccountUuid()), core.string.DirectMembers)
  @Hidden()
    directMembers?: AccountUuid[]

  @Prop(ArrOf(TypeRef(core.class.UserGroup)), core.string.UserGroups)
  @Index(IndexKind.Indexed)
  @Hidden()
    groups?: Ref<UserGroup>[]
}

@Model(core.class.UserGroup, core.class.Doc, DOMAIN_USER_GROUP)
@UX(core.string.UserGroup, undefined, undefined, 'name')
export class TUserGroup extends TDoc implements UserGroup {
  // Not full-text indexed: groups are searched by name in Access control only, and guests must not find them.
  @Prop(TypeString(), core.string.Name)
    name!: string

  @Prop(TypeString(), core.string.Description)
    description?: string

  @Prop(ArrOf(TypeAccountUuid()), core.string.Members)
  @Index(IndexKind.Indexed)
    members!: AccountUuid[]
}

@Model(core.class.InviteAccess, core.class.Doc, DOMAIN_USER_GROUP)
export class TInviteAccess extends TDoc implements InviteAccess {
  @Prop(ArrOf(TypeRef(core.class.UserGroup)), core.string.UserGroups)
    groups!: Ref<UserGroup>[]
}

@Model(core.class.SystemSpace, core.class.Space)
@UX(core.string.Space, undefined, undefined, 'name')
export class TSystemSpace extends TSpace implements Space {}

@Model(core.class.TypedSpace, core.class.Space)
@UX(core.string.TypedSpace, undefined, undefined, 'name')
export class TTypedSpace extends TSpace implements TypedSpace {
  @Prop(TypeRef(core.class.SpaceType), core.string.SpaceType)
    type!: Ref<SpaceType>
}

@Model(core.class.SpaceTypeDescriptor, core.class.Doc, DOMAIN_MODEL)
@UX(core.string.TypedSpace)
export class TSpaceTypeDescriptor extends TDoc implements SpaceTypeDescriptor {
  name!: IntlString
  description!: IntlString
  icon!: Asset
  baseClass!: Ref<Class<Space>>
  availablePermissions!: Ref<Permission>[]
  system?: boolean
}

@Model(core.class.SpaceType, core.class.Doc, DOMAIN_MODEL)
@UX(core.string.SpaceType, undefined, undefined, 'name')
export class TSpaceType extends TDoc implements SpaceType {
  @Prop(TypeString(), core.string.Name)
  @Index(IndexKind.FullText)
    name!: string

  @Prop(TypeString(), core.string.ShortDescription)
    shortDescription?: string

  @Prop(TypeRef(core.class.SpaceTypeDescriptor), core.string.Descriptor)
    descriptor!: Ref<SpaceTypeDescriptor>

  @Prop(TypeRef(core.class.Class), core.string.TargetClass)
    targetClass!: Ref<Class<Space>>

  @Prop(Collection(core.class.Role), core.string.Roles)
    roles!: CollectionSize<Role>

  @Prop(ArrOf(TypeAccountUuid()), core.string.Members)
    members!: AccountUuid[]

  @Prop(TypeBoolean(), core.string.AutoJoin)
    autoJoin?: boolean
}

@Model(core.class.Role, core.class.AttachedDoc, DOMAIN_MODEL)
@UX(core.string.Role, undefined, undefined, 'name')
export class TRole extends TAttachedDoc implements Role {
  @Prop(TypeRef(core.class.SpaceType), core.string.AttachedTo)
  @Index(IndexKind.Indexed)
  @Hidden()
  declare attachedTo: Ref<SpaceType>

  @Prop(TypeRef(core.class.SpaceType), core.string.AttachedToClass)
  @Index(IndexKind.Indexed)
  @Hidden()
  declare attachedToClass: Ref<Class<SpaceType>>

  @Prop(TypeString(), core.string.Collection)
  @Hidden()
    override collection: 'roles' = 'roles'

  @Prop(TypeString(), core.string.Name)
  @Index(IndexKind.FullText)
    name!: string

  @Prop(ArrOf(TypeRef(core.class.Permission)), core.string.Permission)
    permissions!: Ref<Permission>[]
}

@Model(core.class.Permission, core.class.Doc, DOMAIN_MODEL)
@UX(core.string.Permission)
export class TPermission extends TDoc implements Permission {
  label!: IntlString
  txClass?: Ref<Class<Tx>>
  forbid?: boolean
  objectClass?: Ref<Class<Doc<Space>>>
  scope?: 'space' | 'workspace'
  description?: IntlString
  icon?: Asset

  @Prop(TypeBoolean(), getEmbeddedLabel('Guest object creation'))
  @Hidden()
    guestCreate?: boolean
}

@Model(core.class.AttributePermission, core.class.Permission)
@UX(core.string.Permission)
export class TAttributePermission extends TPermission implements AttributePermission {
  attribute!: Ref<AnyAttribute>
}

@Model(core.class.ClassPermission, core.class.Permission)
@UX(core.string.Permission)
export class TClassPermission extends TPermission implements ClassPermission {
  targetClass!: Ref<Class<Doc>>

  @Prop(TypeRef(core.class.Doc), getEmbeddedLabel('Application'))
  @Hidden()
    application?: Ref<Doc>

  @Prop(ArrOf(TypeString()), getEmbeddedLabel('Guest update attributes'))
  @Hidden()
    guestUpdateAttributes?: string[]

  @Prop(TypeRecord(), getEmbeddedLabel('Guest update mixin attributes'))
  @Hidden()
    guestUpdateMixinAttributes?: Record<string, string[]>

  @Prop(TypeRecord(), getEmbeddedLabel('Guest create mixin attributes'))
  @Hidden()
    guestCreateMixinAttributes?: Record<string, string[]>

  @Prop(ArrOf(TypeRef(core.class.Class)), getEmbeddedLabel('Related create classes'))
  @Hidden()
    relatedCreateClasses?: Array<Ref<Class<Doc>>>

  @Prop(ArrOf(TypeString()), getEmbeddedLabel('Sequence namespaces'))
  @Hidden()
    sequenceNamespaces?: string[]

  @Prop(TypeRecord(), getEmbeddedLabel('Guest assignee'))
  @Hidden()
    guestAssignee?: GuestAssigneePolicy
}

@Mixin(core.mixin.SpacesTypeData, core.class.Space)
@UX(getEmbeddedLabel("All spaces' type")) // TODO: add icon?
export class TSpacesTypeData extends TSpace implements RolesAssignment {
  [key: Ref<Role>]: AccountUuid[]
}

// Declared on a class of spaces (e.g. direct messages by the chunter model), read by SpaceSettingsMiddleware.
@Mixin(core.mixin.MemberManagedSpace, core.class.Class)
export class TMemberManagedSpace extends TClass implements MemberManagedSpace {
  managedByMembers!: boolean
}

// Declared on a class of spaces (e.g. channels by the chunter model), read by SpaceSettingsMiddleware.
@Mixin(core.mixin.ManagerInvitedSpace, core.class.Class)
export class TManagerInvitedSpace extends TClass implements ManagerInvitedSpace {
  invitedByManagers!: boolean
}

@Mixin(core.mixin.TxAccessLevel, core.class.Class)
export class TTxAccessLevel extends TClass implements TxAccessLevel {
  createAccessLevel?: AccountRole
  removeAccessLevel?: AccountRole
  updateAccessLevel?: AccountRole
  isIdentity?: boolean
  ownerAttribute?: string
  ownerUpdateAttributes?: string[]
  ownerRemove?: boolean
  guestReaderUpdateAttributes?: string[]
  systemOnly?: boolean
}

@Model(core.class.ModulePermissionGroup, core.class.Doc, DOMAIN_MODEL)
export class TModulePermissionGroup extends TDoc implements ModulePermissionGroup {
  @Prop(TypeRef(core.class.Doc), core.string.AttachedTo)
    application!: Ref<Doc>

  @Prop(TypeString(), core.string.Roles)
    role!: AccountRole

  @Prop(ArrOf(TypeRef(core.class.Permission)), core.string.Permission)
    permissions!: Ref<Permission>[]

  @Prop(ArrOf(TypeRef(core.class.Permission)), core.string.Permission)
    disabledPermissions?: Ref<Permission>[]

  @Prop(TypeRef(core.class.Class), core.string.Class)
    spaceClass!: Ref<Class<Space>>

  @Prop(TypeBoolean(), core.string.Name)
    enabled!: boolean
}
