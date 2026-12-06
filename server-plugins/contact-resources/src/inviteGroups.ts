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
 * User groups of the invite the account joined by (`grant.groups`). Missing groups are skipped: the account service
 * can not check them when the invite is created, and a group may be removed after that.
 */
export async function getGrantGroupTxes (
  control: TriggerControl,
  account: AccountUuid,
  txFactory: TxFactory,
  grant?: PermissionsGrant
): Promise<Tx[]> {
  const refs = grant?.groups
  if (refs == null || refs.length === 0) return []

  const groups = await control.findAll(control.ctx, core.class.UserGroup, { _id: { $in: refs } })
  return groups
    .filter((group) => !group.members.includes(account))
    .map((group) =>
      txFactory.createTxUpdateDoc<UserGroup>(core.class.UserGroup, group.space, group._id, {
        $push: { members: account }
      })
    )
}
