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

import core, { getCurrentAccount, type Space } from '@hcengineering/core'
import { getClient, MessageBox } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import view from '@hcengineering/view'
import { getSoleOwner } from './permissions'
import plugin from './plugin'

/**
 * What a leave of a space does.
 * @public
 */
export interface LeaveSpaceDecision {
  /** Whether to go on with the leave (remove the direct membership). */
  leave: boolean
  /** Whether the user stays a member through bound groups after the leave: keep its notification context. */
  keepsAccess: boolean
}

/**
 * Leaving a space removes only the direct membership: groups bound to the space keep giving access.
 * - The only owner of a private channel: stays until another owner is assigned.
 * - Member through groups only: leaving changes nothing, the user is told which groups give the access.
 * - Direct member also given access by groups: the user confirms, knowing the access stays.
 * - Otherwise (no groups, or a guest who can not read groups): leave as before.
 * @public
 */
export async function decideLeaveSpace (space: Space): Promise<LeaveSpaceDecision> {
  if (getSoleOwner(space) === getCurrentAccount().uuid) {
    return await new Promise<LeaveSpaceDecision>((resolve) => {
      showPopup(
        MessageBox,
        {
          label: view.string.Leave,
          message: plugin.string.LeaveSpaceSoleOwner,
          params: { space: space.name },
          canSubmit: false
        },
        undefined,
        () => {
          resolve({ leave: false, keepsAccess: true })
        }
      )
    })
  }

  const groups = space.groups ?? []
  if (groups.length === 0) return { leave: true, keepsAccess: false }

  const me = getCurrentAccount().uuid
  const memberOf = await getClient().findAll(core.class.UserGroup, { _id: { $in: groups }, members: me })
  if (memberOf.length === 0) return { leave: true, keepsAccess: false }

  const direct = (space.directMembers ?? space.members).includes(me)
  const params = { space: space.name, groups: memberOf.map((group) => group.name).join(', ') }
  // MessageBox: the main button always closes with `true`, `canSubmit` only shows Cancel next to it.
  return await new Promise<LeaveSpaceDecision>((resolve) => {
    showPopup(
      MessageBox,
      direct
        ? {
            label: view.string.Leave,
            message: plugin.string.LeaveSpaceGroupsRemain,
            params,
            okLabel: view.string.Leave
          }
        : // Through groups only: leaving changes nothing, so the dialog only informs and never goes on.
          { label: view.string.Leave, message: plugin.string.LeaveSpaceGroupsOnly, params, canSubmit: false },
      undefined,
      (result) => {
        resolve({ leave: direct && result === true, keepsAccess: true })
      }
    )
  })
}

/**
 * Returns whether to go on with a leave of the space, see {@link decideLeaveSpace}.
 * @public
 */
export async function confirmLeaveSpace (space: Space): Promise<boolean> {
  return (await decideLeaveSpace(space)).leave
}
