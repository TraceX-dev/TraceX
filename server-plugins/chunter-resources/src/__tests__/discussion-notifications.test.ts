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

import chunter, { type Discussion, DiscussionStatus } from '@hcengineering/chunter'
import core, { type Class, type Doc, type Ref, type Space } from '@hcengineering/core'
import { type TriggerControl } from '@hcengineering/server-core'

import { DiscussionTextPresenter, formatDiscussionNotificationTitle } from '../discussion-notifications'

interface OwnerDoc extends Doc {
  title: string
}

const mockOwnerPresenter = jest.fn(async (doc: Doc): Promise<string> => (doc as OwnerDoc).title)

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: jest.fn(async () => mockOwnerPresenter)
}))

const Card = 'card:class:Card' as Ref<Class<Doc>>
const space = 'space' as Ref<Space>
const auditPlan: OwnerDoc = {
  _id: 'card' as Ref<OwnerDoc>,
  _class: Card,
  space,
  modifiedBy: core.account.System,
  modifiedOn: 0,
  title: 'Audit plan'
}

function discussion (name?: string): Discussion {
  return {
    _id: 'd1' as Ref<Discussion>,
    _class: chunter.class.Discussion,
    space,
    modifiedBy: core.account.System,
    modifiedOn: 0,
    attachedTo: auditPlan._id,
    attachedToClass: Card,
    collection: 'discussions',
    ...(name !== undefined ? { name } : {}),
    status: DiscussionStatus.Open,
    members: []
  }
}

function createControl (owners: OwnerDoc[]): { control: TriggerControl, findAll: jest.Mock, warn: jest.Mock } {
  const warn = jest.fn()
  const findAll = jest.fn(async (_ctx: unknown, _class: Ref<Class<Doc>>, query: { _id: Ref<Doc> }) =>
    owners.filter((it) => it._id === query._id)
  )
  const mock = {
    ctx: { warn },
    contextCache: new Map<string, unknown>(),
    findAll,
    hierarchy: {
      hasClass: () => true,
      classHierarchyMixin: (_class: Ref<Class<Doc>>) => (_class === Card ? { presenter: 'card:presenter' } : undefined)
    }
  }
  return { control: mock as unknown as TriggerControl, findAll, warn }
}

describe('formatDiscussionNotificationTitle', () => {
  it('puts the owner title before the discussion name', () => {
    expect(formatDiscussionNotificationTitle('Audit plan', 'General')).toBe('Audit plan › General')
  })

  it('keeps the discussion name alone without an owner title', () => {
    expect(formatDiscussionNotificationTitle(undefined, 'General')).toBe('General')
    expect(formatDiscussionNotificationTitle('  ', 'General')).toBe('General')
  })
})

describe('DiscussionTextPresenter', () => {
  it('names the owner object of the discussion', async () => {
    const { control } = createControl([auditPlan])
    expect(await DiscussionTextPresenter(discussion('General'), control)).toBe('Audit plan › General')
  })

  it('reads the owner once for all receivers of a request', async () => {
    const { control, findAll } = createControl([auditPlan])
    await DiscussionTextPresenter(discussion('General'), control)
    await DiscussionTextPresenter(discussion('General'), control)
    expect(findAll).toHaveBeenCalledTimes(1)
  })

  it('falls back to the discussion name when the owner is not found', async () => {
    const { control } = createControl([])
    expect(await DiscussionTextPresenter(discussion('General'), control)).toBe('General')
  })

  it('does not fail the notification when the owner presenter fails', async () => {
    mockOwnerPresenter.mockRejectedValueOnce(new Error('broken'))
    const { control, warn } = createControl([auditPlan])
    expect(await DiscussionTextPresenter(discussion('General'), control)).toBe('General')
    expect(await DiscussionTextPresenter(discussion('General'), control)).toBe('General')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('works without a request cache', async () => {
    const { control } = createControl([auditPlan])
    // E.g. the AI tools call text presenters with their own context.
    const withoutCache: Partial<TriggerControl> = { ...control, contextCache: undefined }
    const title = await DiscussionTextPresenter(discussion('General'), withoutCache as TriggerControl)
    expect(title).toBe('Audit plan › General')
  })
})
