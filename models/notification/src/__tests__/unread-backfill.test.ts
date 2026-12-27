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

import activity from '@hcengineering/activity'
import { readOnlyGuestAccountUuid } from '@hcengineering/core'
import { type MigrationClient } from '@hcengineering/model'
import notification, { DOMAIN_DOC_NOTIFY, DOMAIN_NOTIFICATION } from '@hcengineering/notification'

import { backfillWorkspaceUnread } from '../migration'

const DOMAIN_MESSAGES = 'activity'
const mention = 'notification:class:MentionInboxNotification'

interface TestNotification {
  _class: string
  user: string
  docNotifyContext: string
  isViewed: boolean
  archived: boolean
  attachedTo?: string
  createdOn?: number
}

function common (user: string, overrides: Partial<TestNotification> = {}): TestNotification {
  return {
    _class: notification.class.CommonInboxNotification,
    user,
    docNotifyContext: 'c1',
    isViewed: false,
    archived: false,
    createdOn: 1,
    ...overrides
  }
}

function activityNotification (user: string, overrides: Partial<TestNotification> = {}): TestNotification {
  return common(user, { _class: notification.class.ActivityInboxNotification, attachedTo: 'm1', ...overrides })
}

function matches (doc: any, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, cond]) => {
    if (cond !== null && typeof cond === 'object') {
      if (cond.$in !== undefined && !cond.$in.includes(doc[key])) return false
      if (cond.$nin?.includes(doc[key]) === true) return false
      return true
    }
    return doc[key] === cond
  })
}

// Minimal MigrationClient over in-memory notifications, contexts and messages.
function createClient (
  notifications: TestNotification[],
  contexts: string[] = ['c1'],
  messages: string[] = ['m1'],
  traverseBatch = 500
): any {
  const domains: Record<string, any[]> = {
    [DOMAIN_NOTIFICATION]: notifications,
    [DOMAIN_DOC_NOTIFY]: contexts.map((_id) => ({ _id })),
    [DOMAIN_MESSAGES]: messages.map((_id) => ({ _id }))
  }
  const select = (domain: string, query: any): any[] => domains[domain].filter((doc) => matches(doc, query))

  return {
    hierarchy: {
      getDescendants: (_class: string) =>
        _class === notification.class.CommonInboxNotification ? [_class, mention] : [_class],
      getDomain: (_class: string) => {
        expect(_class).toBe(activity.class.ActivityMessage)
        return DOMAIN_MESSAGES
      }
    },
    groupBy: jest.fn(async (domain: string, field: string, query: any) => {
      const res = new Map<string, number>()
      for (const doc of select(domain, query)) res.set(doc[field], (res.get(doc[field]) ?? 0) + 1)
      return res
    }),
    find: jest.fn(async (domain: string, query: any, options?: any) => {
      let res = select(domain, query)
      if (options?.sort?.createdOn !== undefined) {
        res = [...res].sort((a, b) => (b.createdOn - a.createdOn) * (options.sort.createdOn === -1 ? 1 : -1))
      }
      return options?.limit !== undefined ? res.slice(0, options.limit) : res
    }),
    traverse: jest.fn(async (domain: string, query: any) => {
      const docs = select(domain, query)
      let offset = 0
      return {
        next: async () => {
          const batch = docs.slice(offset, offset + traverseBatch)
          offset += traverseBatch
          return batch.length > 0 ? batch : null
        },
        close: jest.fn(async () => {})
      }
    }),
    accountClient: { raiseWorkspaceMembersUnread: jest.fn(async () => {}) },
    logger: { log: jest.fn(), error: jest.fn() },
    wsIds: { uuid: 'ws-uuid' }
  }
}

async function run (client: any): Promise<string[][]> {
  await backfillWorkspaceUnread(client as MigrationClient)
  return client.accountClient.raiseWorkspaceMembersUnread.mock.calls.map((call: [string[]]) => [...call[0]].sort())
}

describe('backfillWorkspaceUnread', () => {
  test('raises the flag for members with unread common or activity notifications', async () => {
    const client = createClient([
      common('a1'),
      common('a1', { _class: mention }),
      activityNotification('a2'),
      common('a3', { isViewed: true }),
      activityNotification('a4', { archived: true })
    ])

    expect(await run(client)).toEqual([['a1', 'a2']])
  })

  test('does not call the account service when nothing is unread', async () => {
    const client = createClient([common('a1', { isViewed: true })])

    expect(await run(client)).toEqual([])
    expect(client.find).not.toHaveBeenCalled()
    expect(client.traverse).not.toHaveBeenCalled()
  })

  test('ignores notification classes the Inbox does not show', async () => {
    const client = createClient([common('a1', { _class: 'notification:class:InboxNotification' })])

    expect(await run(client)).toEqual([])
  })

  test('ignores notifications whose context no longer exists', async () => {
    const client = createClient([
      common('a1'),
      common('a2', { docNotifyContext: 'gone' }),
      activityNotification('a3', { docNotifyContext: 'gone' })
    ])

    expect(await run(client)).toEqual([['a1']])
  })

  test('does nothing when every unread notification is orphaned', async () => {
    const client = createClient([common('a1', { docNotifyContext: 'gone' })])

    expect(await run(client)).toEqual([])
  })

  test('ignores activity notifications whose message no longer exists', async () => {
    const client = createClient([
      activityNotification('a1', { attachedTo: 'removed' }),
      activityNotification('a2', { attachedTo: 'removed' }),
      activityNotification('a2')
    ])

    expect(await run(client)).toEqual([['a2']])
  })

  test('ignores unread activity notifications older than the latest 1000 the Inbox loads', async () => {
    // a1: 1000 newer viewed notifications push the single unread one out of the loaded window.
    // a2: the unread one is the newest, so it is loaded. a3: fewer than 1000, no cut-off at all.
    const viewed = (user: string, from: number): TestNotification[] =>
      Array.from({ length: 1000 }, (_, i) => activityNotification(user, { isViewed: true, createdOn: from + i }))
    const client = createClient([
      activityNotification('a1', { createdOn: 1 }),
      ...viewed('a1', 100),
      activityNotification('a2', { createdOn: 5000 }),
      ...viewed('a2', 100),
      activityNotification('a3', { createdOn: 1 })
    ])

    expect(await run(client)).toEqual([['a2', 'a3']])
  })

  test('archived notifications do not count towards the loaded window', async () => {
    const archived = Array.from({ length: 1000 }, (_, i) =>
      activityNotification('a1', { isViewed: true, archived: true, createdOn: 100 + i })
    )
    const client = createClient([activityNotification('a1', { createdOn: 1 }), ...archived])

    expect(await run(client)).toEqual([['a1']])
  })

  test('skips the shared read-only guest account', async () => {
    const client = createClient([
      common(readOnlyGuestAccountUuid),
      activityNotification(readOnlyGuestAccountUuid),
      common('a1')
    ])

    expect(await run(client)).toEqual([['a1']])
  })

  test('handles activity notifications spread over several traverse batches', async () => {
    const client = createClient(
      [activityNotification('a1', { attachedTo: 'removed' }), activityNotification('a2'), activityNotification('a3')],
      ['c1'],
      ['m1'],
      1
    )

    expect(await run(client)).toEqual([['a2', 'a3']])
  })

  test('splits large workspaces into several account service calls', async () => {
    const client = createClient(Array.from({ length: 1201 }, (_, i) => common(`a${i}`)))

    const calls = await run(client)

    expect(calls.map((it) => it.length)).toEqual([500, 500, 201])
    expect(new Set(calls.flat()).size).toBe(1201)
  })
})
