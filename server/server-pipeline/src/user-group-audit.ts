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
  type Space,
  supportsUserGroups,
  touchesAttribute,
  type TxUpdateDoc,
  type UserGroup
} from '@hcengineering/core'
import type { AuditEvent } from '@hcengineering/server-core'
import type { TxAuditRule } from './tx-audit'

/** Ids that are only in `ids`; undefined when there are none, so the attribute is left out of the event. */
function missingIn (ids?: string[] | null, other?: string[] | null): string[] | undefined {
  const result = [...new Set(ids ?? [])].filter((id) => !(other ?? []).includes(id))
  return result.length > 0 ? result : undefined
}

function groupEvents (before?: UserGroup, after?: UserGroup): AuditEvent[] {
  if (after === undefined) {
    return before === undefined ? [] : [{ event: 'workspace.user-group.delete', groupName: before.name }]
  }
  const groupName = after.name
  const addedAccounts = missingIn(after.members, before?.members)
  if (before === undefined) return [{ event: 'workspace.user-group.create', groupName, addedAccounts }]

  const events: AuditEvent[] = []
  if (before.name !== groupName) {
    events.push({ event: 'workspace.user-group.rename', groupName, previousGroupName: before.name })
  }
  const removedAccounts = missingIn(before.members, after.members)
  if (addedAccounts !== undefined || removedAccounts !== undefined) {
    events.push({ event: 'workspace.user-group.members.change', groupName, addedAccounts, removedAccounts })
  }
  return events
}

function bindingEvents (before?: Space, after?: Space): AuditEvent[] {
  const addedGroups = missingIn(after?.groups, before?.groups)
  const removedGroups = missingIn(before?.groups, after?.groups)
  if (addedGroups === undefined && removedGroups === undefined) return []
  return [{ event: 'workspace.user-group.bindings.change', spaceName: after?.name, addedGroups, removedGroups }]
}

/** Changes of user groups and of their bindings to spaces. Deletion of a group covers the derived unbinding. */
export const userGroupAuditRules: TxAuditRule[] = [
  {
    targetType: 'user-group',
    matches: (tx, hierarchy) =>
      hierarchy.isDerived(tx.objectClass, core.class.UserGroup) &&
      (tx._class === core.class.TxCreateDoc ||
        tx._class === core.class.TxRemoveDoc ||
        (tx._class === core.class.TxUpdateDoc &&
          ['name', 'members'].some((key) => touchesAttribute((tx as TxUpdateDoc<UserGroup>).operations, key)))),
    events: (before, after) => groupEvents(before as UserGroup | undefined, after as UserGroup | undefined)
  },
  {
    targetType: 'space',
    matches: (tx, hierarchy) =>
      supportsUserGroups(hierarchy, tx.objectClass) &&
      (tx._class === core.class.TxCreateDoc ||
        (tx._class === core.class.TxUpdateDoc && touchesAttribute((tx as TxUpdateDoc<Space>).operations, 'groups'))),
    events: (before, after) => bindingEvents(before as Space | undefined, after as Space | undefined)
  }
]
