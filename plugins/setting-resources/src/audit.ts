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

import contact from '@hcengineering/contact'
import core, {
  AccountRole,
  OWNER_AUDIT_EVENTS,
  isOwnerAuditEventName,
  type Class,
  type Doc,
  type OwnerAuditEventName,
  type Ref
} from '@hcengineering/core'
import type { WorkspaceAuditEvent } from '@hcengineering/account-client'
import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'
import { StateType, type DropdownIntlItem } from '@hcengineering/ui'
import setting from './plugin'

export const AUDIT_EVENT_LABELS: Record<OwnerAuditEventName, IntlString> = {
  'workspace.create': setting.string.WorkspaceCreated,
  'workspace.rename': setting.string.WorkspaceRenamed,
  'workspace.deletion.schedule': setting.string.WorkspaceDeletionScheduled,
  'workspace.invite.create': setting.string.InvitationCreated,
  'workspace.invite.revoke': setting.string.InvitationRevoked,
  'workspace.invite.limit.exceeded': setting.string.InvitationUsageLimitReached,
  'workspace.invite.send': setting.string.InvitationSent,
  'workspace.invite.resend': setting.string.InvitationResent,
  'workspace.access.link.create': setting.string.AccessLinkCreated,
  'workspace.member.join': setting.string.MemberJoined,
  'workspace.member.assign': setting.string.MemberAssigned,
  'workspace.member.role.change': setting.string.MemberRoleChanged,
  'workspace.member.remove': setting.string.MemberRemoved,
  'workspace.permission.assign': setting.string.PermissionAssigned,
  'workspace.permission.revoke': setting.string.PermissionRevoked,
  'workspace.guests.readonly.change': setting.string.ReadOnlyGuestAccessChanged,
  'workspace.guests.signup.change': setting.string.GuestSignUpPolicyChanged,
  'workspace.password.policy.change': setting.string.PasswordPolicyChanged,
  'workspace.user-group.bindings.change': setting.string.SpaceUserGroupsChanged,
  'workspace.user-group.create': setting.string.UserGroupCreated,
  'workspace.user-group.delete': setting.string.UserGroupDeleted,
  'workspace.user-group.members.change': setting.string.UserGroupMembersChanged,
  'workspace.user-group.rename': setting.string.UserGroupRenamed,
  'integration.create': setting.string.IntegrationCreated,
  'integration.update': setting.string.IntegrationUpdated,
  'integration.delete': setting.string.IntegrationDeleted,
  'integration.secret.add': setting.string.IntegrationSecretAdded,
  'integration.secret.update': setting.string.IntegrationSecretUpdated,
  'integration.secret.delete': setting.string.IntegrationSecretDeleted,
  'integration.secret.read': setting.string.IntegrationSecretAccessed,
  'account.api-key.create': setting.string.ApiKeyCreated,
  'account.api-key.revoke': setting.string.ApiKeyRevoked,
  'account.guest.login': setting.string.GuestLoggedIn,
  'workspace.data.export': setting.string.DataExported,
  'workspace.data.transfer': setting.string.DataTransferred,
  'workspace.backup.download': setting.string.BackupDownloaded,
  'document.export': setting.string.DocumentExported,
  'meeting.guest.invite.create': setting.string.MeetingGuestInviteCreated,
  'meeting.guest.invite.revoke': setting.string.MeetingGuestInviteRevoked,
  'meeting.guest.admit': setting.string.MeetingGuestAdmitted,
  'meeting.guest.deny': setting.string.MeetingGuestDenied,
  'meeting.guest.disconnect': setting.string.MeetingGuestsDisconnected,
  'meeting.guest.join': setting.string.MeetingGuestJoined,
  'meeting.guest.leave': setting.string.MeetingGuestLeft,
  'meeting.guest.mute': setting.string.MeetingGuestMuted,
  'meeting.guest.remove': setting.string.MeetingGuestRemoved,
  'meeting.guest.request': setting.string.MeetingGuestRequested
}

export const AUDIT_EVENT_ITEMS: DropdownIntlItem[] = OWNER_AUDIT_EVENTS.map((id) => ({
  id,
  label: AUDIT_EVENT_LABELS[id]
}))

export const AUDIT_OUTCOME_LABELS: Record<WorkspaceAuditEvent['outcome'], IntlString> = {
  succeeded: setting.string.Succeeded,
  denied: setting.string.Denied,
  failed: setting.string.Failed
}

export const AUDIT_OUTCOME_TYPES: Record<WorkspaceAuditEvent['outcome'], StateType> = {
  succeeded: StateType.Positive,
  denied: StateType.Regular,
  failed: StateType.Negative
}

export const AUDIT_ATTRIBUTE_LABELS: Record<string, IntlString> = {
  targetAccountUuid: setting.string.AccountId,
  subjectAccountUuid: setting.string.AccountId,
  targetPersonUuid: contact.string.Person,
  role: setting.string.Role,
  targetRole: setting.string.NewRole,
  permission: setting.string.Permission,
  accountIds: setting.string.AffectedAccounts,
  groupName: core.string.UserGroup,
  previousGroupName: setting.string.PreviousGroupName,
  spaceName: core.string.Space,
  addedAccounts: setting.string.AddedAccounts,
  removedAccounts: setting.string.RemovedAccounts,
  addedGroups: setting.string.AddedGroups,
  removedGroups: setting.string.RemovedGroups,
  region: setting.string.Region,
  autoJoin: setting.string.AutomaticJoin,
  isShareLink: setting.string.ShareLink,
  readOnlyGuestsAllowed: setting.string.ReadOnlyGuestsAllowed,
  guestSignUpAllowed: setting.string.GuestSignUpAllowed,
  days: setting.string.PasswordAgeDays,
  kind: setting.string.IntegrationKind,
  format: setting.string.ExportFormat,
  objectClass: setting.string.ObjectType,
  direction: setting.string.TransferDirection,
  sourceWorkspaceUuid: setting.string.SourceWorkspace,
  targetWorkspaceUuid: setting.string.TargetWorkspace,
  exportedCount: setting.string.ExportedDocuments,
  includeAttachments: setting.string.AttachmentsIncluded,
  fileName: setting.string.FileName,
  guestName: setting.string.GuestName
}

export function getAuditEventLabel (event: string): IntlString {
  return isOwnerAuditEventName(event) ? AUDIT_EVENT_LABELS[event] : setting.string.UnknownEvent
}

export function getAuditTarget (event: WorkspaceAuditEvent): string | undefined {
  const { targetAccountUuid, targetPersonUuid, subjectAccountUuid } = event.attributes
  const identity = event.targetType === 'account' || event.targetType === 'person' ? event.targetId : undefined
  const target = targetAccountUuid ?? targetPersonUuid ?? subjectAccountUuid ?? identity
  return typeof target === 'string' ? target : undefined
}

export function getAuditTargetName (event: WorkspaceAuditEvent): string | undefined {
  const { groupName, spaceName } = event.attributes
  if (event.targetType === 'user-group' && typeof groupName === 'string') return groupName
  if (event.targetType === 'space' && typeof spaceName === 'string') return spaceName
  return undefined
}

/** Class label for an exported object type; the stored ref is kept when the class is not in this model. */
export function getAuditClassLabel (
  objectClass: string,
  findClass: (_class: Ref<Class<Doc>>) => { label: IntlString } | undefined
): IntlString {
  try {
    return findClass(objectClass as Ref<Class<Doc>>)?.label ?? getEmbeddedLabel(objectClass)
  } catch {
    return getEmbeddedLabel(objectClass)
  }
}

/** Readable transfer direction; unknown future values are shown as stored. */
export function getAuditDirectionLabel (direction: string): IntlString {
  switch (direction) {
    case 'outgoing':
      return setting.string.TransferOutgoing
    case 'incoming':
      return setting.string.TransferIncoming
    default:
      return getEmbeddedLabel(direction)
  }
}

/** Keep stored role values readable without guessing a role for unknown future values. */
export function getAuditRoleLabel (role: string): IntlString {
  switch (role) {
    case AccountRole.ReadOnlyGuest:
      return setting.string.ReadonlyGuest
    case AccountRole.Guest:
      return setting.string.Guest
    case AccountRole.User:
      return setting.string.User
    case AccountRole.Maintainer:
      return setting.string.Maintainer
    case AccountRole.Owner:
      return setting.string.Owner
    case AccountRole.Admin:
      return setting.string.Admin
    default:
      return getEmbeddedLabel(role)
  }
}
