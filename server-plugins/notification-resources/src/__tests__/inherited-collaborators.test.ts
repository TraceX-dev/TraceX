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
  type AttachedDoc,
  type Class,
  type ClassCollaborators,
  type Collaborator,
  type Doc,
  type MeasureContext,
  type Ref,
  type Space
} from '@hcengineering/core'
import { type ActivityMessage } from '@hcengineering/activity'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { type Employee } from '@hcengineering/contact'
import notification, { type DocNotifyContext } from '@hcengineering/notification'
import { jsonToMarkup, MarkupNodeType } from '@hcengineering/text-core'
import { type TriggerControl } from '@hcengineering/server-core'

import { getInheritedCollaborators } from '../index'

const Card = 'card:class:Card' as Ref<Class<Doc>>
const Discussion = 'chunter:class:Discussion' as Ref<Class<Doc>>
const space = 'space' as Ref<Space>
const alice = 'alice' as AccountUuid
const bob = 'bob' as AccountUuid
const carol = 'carol' as AccountUuid

interface OwnerDoc extends Doc {
  assignee?: AccountUuid
}

const discussion: AttachedDoc = {
  _id: 'd1' as Ref<AttachedDoc>,
  _class: Discussion,
  space,
  modifiedBy: core.account.System,
  modifiedOn: 0,
  attachedTo: 'card' as Ref<Doc>,
  attachedToClass: Card,
  collection: 'discussions'
}

function collaborator (attachedTo: Ref<Doc>, account: AccountUuid): Collaborator {
  return {
    _id: `${attachedTo}-${account}` as Ref<Collaborator>,
    _class: core.class.Collaborator,
    space,
    modifiedBy: core.account.System,
    modifiedOn: 0,
    attachedTo,
    attachedToClass: Card,
    collection: 'collaborators',
    collaborator: account
  }
}

function chatMessage (mentioned: string): ActivityMessage {
  const message: Partial<ChatMessage> = {
    _id: 'm1' as Ref<ChatMessage>,
    _class: chunter.class.ChatMessage,
    message: jsonToMarkup({
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [
            { type: MarkupNodeType.reference, attrs: { id: mentioned, objectclass: contact.class.Person, label: 'A' } },
            { type: MarkupNodeType.text, text: ' please check' }
          ]
        }
      ]
    })
  }
  return message as ChatMessage
}

interface State {
  collaborators?: Collaborator[]
  muted?: AccountUuid[]
  owner?: OwnerDoc
  // Person -> account.
  employees?: Record<string, AccountUuid>
  ownerFields?: Array<keyof OwnerDoc>
}

function createControl (state: State): TriggerControl {
  const ownerMixin: Partial<ClassCollaborators<OwnerDoc>> = { attachedTo: Card, fields: state.ownerFields ?? [] }
  const mock = {
    findAll: async (_ctx: unknown, _class: Ref<Class<Doc>>, query: Record<string, unknown>) => {
      if (_class === core.class.Collaborator) {
        return (state.collaborators ?? []).filter((it) => it.attachedTo === query.attachedTo)
      }
      if (_class === notification.class.DocNotifyContext) {
        expect(query).toEqual({ objectId: discussion._id, muted: true })
        const contexts: Array<Pick<DocNotifyContext, 'user'>> = (state.muted ?? []).map((user) => ({ user }))
        return contexts
      }
      if (_class === contact.mixin.Employee) {
        const ids = (query._id as { $in: string[] }).$in
        const employees: Array<Pick<Employee, 'personUuid'>> = ids
          .filter((it) => state.employees?.[it] !== undefined)
          .map((it) => ({ personUuid: state.employees?.[it] }))
        return employees
      }
      return state.owner !== undefined && state.owner._id === query._id ? [state.owner] : []
    },
    modelDb: {
      findAllSync: () => (state.ownerFields !== undefined ? [ownerMixin] : [])
    },
    hierarchy: {
      hasClass: () => true,
      getAncestors: (_class: Ref<Class<Doc>>) => [_class],
      findAttribute: () => ({ type: { _class: core.class.TypeAccountUuid } }),
      isDerived: (_class: Ref<Class<Doc>>, base: Ref<Class<Doc>>) => _class === base
    }
  }
  return mock as unknown as TriggerControl
}

const ctxMock = {
  with: async (_name: string, _params: unknown, op: (ctx: unknown) => unknown): Promise<unknown> => await op(ctxMock)
}
const ctx = ctxMock as unknown as MeasureContext

describe('getInheritedCollaborators', () => {
  it('adds the owner collaborators to the own ones without duplicates', async () => {
    const control = createControl({
      collaborators: [collaborator(discussion.attachedTo, alice), collaborator(discussion.attachedTo, bob)]
    })
    const result = await getInheritedCollaborators(ctx, control, discussion, [bob, carol])
    expect(result.sort()).toEqual([alice, bob, carol])
  })

  it('skips everyone who muted the document, own collaborators included', async () => {
    const control = createControl({
      collaborators: [collaborator(discussion.attachedTo, alice)],
      muted: [alice, carol]
    })
    expect(await getInheritedCollaborators(ctx, control, discussion, [bob, carol])).toEqual([bob])
  })

  it('delivers a message to a muted user mentioned in it', async () => {
    const control = createControl({
      collaborators: [collaborator(discussion.attachedTo, alice), collaborator(discussion.attachedTo, carol)],
      muted: [alice, carol],
      employees: { 'alice-person': alice }
    })
    const result = await getInheritedCollaborators(ctx, control, discussion, [bob], [chatMessage('alice-person')])
    expect(result.sort()).toEqual([alice, bob])
  })

  it('falls back to the owner fields while its collaborators are not stored yet', async () => {
    const owner: OwnerDoc = {
      _id: discussion.attachedTo,
      _class: Card,
      space,
      modifiedBy: core.account.System,
      modifiedOn: 0,
      assignee: alice
    }
    const control = createControl({ owner, ownerFields: ['assignee'] })
    expect(await getInheritedCollaborators(ctx, control, discussion, [bob])).toEqual([bob, alice])
  })

  it('returns the own collaborators for a document without an owner', async () => {
    const { attachedTo, attachedToClass, collection, ...detached } = discussion
    const control = createControl({ collaborators: [collaborator('card' as Ref<Doc>, alice)] })
    expect(await getInheritedCollaborators(ctx, control, detached, [bob])).toEqual([bob])
  })

  it('does not look for muted contexts when nobody follows the document', async () => {
    const control = createControl({ muted: [alice] })
    const findAll = jest.spyOn(control, 'findAll')
    expect(await getInheritedCollaborators(ctx, control, discussion, [])).toEqual([])
    expect(findAll.mock.calls.map((it) => it[1])).not.toContain(notification.class.DocNotifyContext)
  })
})
