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

import type { AccountUuid, Ref, Space, UserGroup } from '@hcengineering/core'

function sameItems<T> (left: T[], right: T[]): boolean {
  const set = new Set(left)
  return set.size === new Set(right).size && right.every((it) => set.has(it))
}

/**
 * The membership part of a space update made by a settings dialog with `SpaceSettingsForm`.
 *
 * When the form edits direct members (`directMembers` bound, a space with user groups), only `directMembers` is
 * written: the server computes `members` from them and the groups. A full `members` list can not tell an account
 * that becomes a direct member from one that is already a member through a group.
 * Otherwise `members` is written as before. Bound `groups` are written when they changed. Empty when nothing changed.
 */
export function getSpaceMembersUpdate (
  space: Space,
  members: AccountUuid[],
  directMembers: AccountUuid[] | undefined,
  groups?: Array<Ref<UserGroup>>
): { members?: AccountUuid[], directMembers?: AccountUuid[], groups?: Array<Ref<UserGroup>> } {
  const result: { members?: AccountUuid[], directMembers?: AccountUuid[], groups?: Array<Ref<UserGroup>> } = {}
  if (directMembers !== undefined) {
    if (!sameItems(space.directMembers ?? space.members, directMembers)) result.directMembers = directMembers
  } else if (!sameItems(space.members, members)) {
    result.members = members
  }
  if (groups !== undefined && !sameItems(space.groups ?? [], groups)) result.groups = groups
  return result
}

/**
 * The membership part of the data of a space created by a dialog with `SpaceSettingsForm`.
 *
 * The server computes `members` of the created space from `directMembers` and `groups`, so members given by the
 * selected groups do not become direct ones. Without `directMembers` (no user groups) only `members` is written.
 */
export function getSpaceMembersData (
  members: AccountUuid[],
  directMembers: AccountUuid[] | undefined,
  groups?: Array<Ref<UserGroup>>
): Pick<Space, 'members' | 'directMembers' | 'groups'> {
  const result: Pick<Space, 'members' | 'directMembers' | 'groups'> = { members }
  if (directMembers !== undefined) result.directMembers = directMembers
  if (groups !== undefined && groups.length > 0) result.groups = groups
  return result
}
