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
  type AccountUuid,
  type PermissionsGrant,
  type Tx,
  type TxFactory,
  type UserGroup
} from '@hcengineering/core'
import { type TriggerControl } from '@hcengineering/server-core'

/**
 * Adds the account to the user groups of the invite it joined by (`grant.inviteAccess`). A removed access
 * document or group is skipped: the invite outlives them.
 */
export async function getGrantGroupTxes (
  control: TriggerControl,
  account: AccountUuid,
  txFactory: TxFactory,
  grant?: PermissionsGrant
): Promise<Tx[]> {
  const accessRef = grant?.inviteAccess
  if (accessRef === undefined) return []

  const access = (await control.findAll(control.ctx, core.class.InviteAccess, { _id: accessRef }, { limit: 1 }))[0]
  const refs = access?.groups ?? []
  if (refs.length === 0) return []

  const groups = await control.findAll(control.ctx, core.class.UserGroup, { _id: { $in: refs } })
  return groups
    .filter((group) => !group.members.includes(account))
    .map((group) =>
      txFactory.createTxUpdateDoc<UserGroup>(core.class.UserGroup, group.space, group._id, {
        $push: { members: account }
      })
    )
}
