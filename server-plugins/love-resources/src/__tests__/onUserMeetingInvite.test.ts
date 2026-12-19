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

import contact, { type Employee, type Person, type PersonSpace } from '@hcengineering/contact'
import core, {
  generateId,
  TxFactory,
  type AccountUuid,
  type Class,
  type Doc,
  type DocumentQuery,
  type Ref,
  type Tx,
  type TxCreateDoc
} from '@hcengineering/core'
import love, { type UserMeetingInvite } from '@hcengineering/love'
import { type TriggerControl } from '@hcengineering/server-core'

import { OnUserMeetingInvite } from '../index'

jest.mock('@hcengineering/server-contact', () => ({
  getSocialStrings: async () => []
}))

jest.mock('@hcengineering/server-notification-resources', () => ({
  getCommonNotificationTxes: async () => [],
  getNotificationContent: async () => ({}),
  getSenderInfo: async () => ({})
}))

const sender = 'sender' as Ref<Person>
const recipient = 'recipient' as Ref<Person>
const recipientSpace = 'recipient-space' as Ref<PersonSpace>
const senderSpace = 'sender-space' as Ref<PersonSpace>
const recipientAccount = 'recipient-account' as AccountUuid

function createControl (employees: Array<Partial<Employee>>): TriggerControl {
  const findAll = jest.fn(async (_ctx: any, _class: Ref<Class<Doc>>, query: DocumentQuery<Doc>): Promise<any[]> => {
    if (_class === contact.class.PersonSpace) {
      return (query as any).person === recipient ? [{ _id: recipientSpace, person: recipient }] : []
    }
    if (_class === contact.mixin.Employee) {
      return employees.filter((it) => it._id === (query as any)._id)
    }
    return []
  })
  return {
    ctx: {} as any,
    findAll,
    txFactory: new TxFactory(core.account.System),
    cache: new Map<string, any>(),
    removedMap: new Map()
  } as unknown as TriggerControl
}

function inviteTx (): Tx {
  return new TxFactory(core.account.System).createTxCreateDoc(
    love.class.UserMeetingInvite,
    senderSpace,
    {
      kind: 'invite-request',
      from: sender,
      to: recipient,
      expiresAt: Date.now() + 30000,
      status: 'pending'
    },
    generateId<UserMeetingInvite>()
  )
}

function getResponse (txes: Tx[]): TxCreateDoc<UserMeetingInvite> | undefined {
  return txes.find(
    (it) =>
      it._class === core.class.TxCreateDoc && (it as TxCreateDoc<Doc>).objectClass === love.class.UserMeetingInvite
  ) as TxCreateDoc<UserMeetingInvite> | undefined
}

describe('OnUserMeetingInvite', () => {
  it('addresses the invite-response to the account of the recipient', async () => {
    const control = createControl([
      { _id: recipient as Ref<Employee>, active: true, personUuid: recipientAccount, role: 'GUEST' }
    ])

    const response = getResponse(await OnUserMeetingInvite([inviteTx()], control))

    expect(response?.objectSpace).toBe(recipientSpace)
    expect(response?.attributes.kind).toBe('invite-response')
    expect(response?.attributes.toAccount).toBe(recipientAccount)
  })

  it('creates the invite-response without an account for a person who has none', async () => {
    const control = createControl([])

    const response = getResponse(await OnUserMeetingInvite([inviteTx()], control))

    expect(response?.attributes.kind).toBe('invite-response')
    expect('toAccount' in (response?.attributes ?? {})).toBe(false)
  })
})
