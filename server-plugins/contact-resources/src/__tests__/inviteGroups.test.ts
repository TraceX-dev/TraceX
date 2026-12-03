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
  type Ref,
  type TxUpdateDoc,
  TxFactory,
  type UserGroup
} from '@hcengineering/core'
import { type TriggerControl } from '@hcengineering/server-core'
import { getGrantGroupTxes } from '../inviteGroups'

const account = 'acc-new' as AccountUuid
const other = 'acc-other' as AccountUuid
const factory = new TxFactory(core.account.System)

function group (_id: string, members: AccountUuid[]): UserGroup {
  return {
    _id: _id as Ref<UserGroup>,
    _class: core.class.UserGroup,
    space: core.space.UserGroups,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    name: _id,
    members
  }
}

function control (groups: UserGroup[]): TriggerControl & { findAll: jest.Mock } {
  const findAll = jest.fn(async (_ctx: unknown, _class: unknown, query: { _id: { $in: string[] } }) =>
    groups.filter((it) => query._id.$in.includes(it._id))
  )
  return { ctx: {}, findAll } as unknown as TriggerControl & { findAll: jest.Mock }
}

describe('user groups of the invite on employee activation', () => {
  it('adds the account to the existing groups of the invite', async () => {
    const ctl = control([group('g1', [other]), group('g2', [])])

    const txes = (await getGrantGroupTxes(ctl, account, factory, {
      groups: ['g1', 'g2', 'removed'] as Array<Ref<UserGroup>>
    })) as Array<TxUpdateDoc<UserGroup>>

    expect(txes.map((tx) => tx.objectId)).toEqual(['g1', 'g2'])
    for (const tx of txes) {
      expect(tx.objectClass).toBe(core.class.UserGroup)
      expect(tx.objectSpace).toBe(core.space.UserGroups)
      expect(tx.operations).toEqual({ $push: { members: account } })
    }
  })

  it('skips groups the account is already a member of', async () => {
    const ctl = control([group('g1', [account])])

    await expect(
      getGrantGroupTxes(ctl, account, factory, { groups: ['g1'] as Array<Ref<UserGroup>> })
    ).resolves.toEqual([])
  })

  it('does nothing without invite groups', async () => {
    const ctl = control([group('g1', [])])

    await expect(getGrantGroupTxes(ctl, account, factory, undefined)).resolves.toEqual([])
    await expect(getGrantGroupTxes(ctl, account, factory, { spaces: [] })).resolves.toEqual([])
    expect(ctl.findAll).not.toHaveBeenCalled()
  })
})
