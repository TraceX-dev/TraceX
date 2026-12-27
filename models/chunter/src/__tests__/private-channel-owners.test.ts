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

import { type Channel } from '@hcengineering/chunter'
import { DOMAIN_SPACE, type AccountUuid } from '@hcengineering/core'
import { type MigrationClient } from '@hcengineering/model'
import { removeLeftChannelOwners } from '../migration'
import chunter from '../plugin'

const A = 'acc-a' as AccountUuid
const B = 'acc-b' as AccountUuid

function createClient (channels: Array<Partial<Channel>>): { client: MigrationClient, update: jest.Mock } {
  const update = jest.fn(async (_domain: string, query: any, ops: any) => {
    Object.assign(channels.find((it) => it._id === query._id) as any, ops)
  })
  const client = {
    logger: { log: jest.fn(), error: jest.fn() },
    traverse: async (domain: string, query: any) => {
      expect(domain).toBe(DOMAIN_SPACE)
      expect(query).toEqual({ _class: chunter.class.Channel, private: true })
      let done = false
      return {
        next: async () => {
          if (done) return null
          done = true
          return channels
        },
        close: async () => {}
      }
    },
    update
  } as unknown as MigrationClient
  return { client, update }
}

describe('removeLeftChannelOwners', () => {
  it('removes owners who are not members and is idempotent', async () => {
    const channels: Array<Partial<Channel>> = [
      { _id: 'kept' as any, members: [A, B], owners: [A] },
      { _id: 'one-left' as any, members: [B], owners: [A, B] },
      { _id: 'all-left' as any, members: [B], owners: [A] },
      { _id: 'no-owners' as any, members: [B] }
    ]
    const { client, update } = createClient(channels)
    await removeLeftChannelOwners(client)
    expect(channels.map((it) => it.owners)).toEqual([[A], [B], [], undefined])
    expect(update).toHaveBeenCalledTimes(2)

    const again = createClient(channels)
    await removeLeftChannelOwners(again.client)
    expect(again.update).not.toHaveBeenCalled()
  })
})
