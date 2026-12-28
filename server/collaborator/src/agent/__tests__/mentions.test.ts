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

import contact, { type Organization, type Person } from '@hcengineering/contact'
import {
  type Class,
  type Doc,
  type DocumentQuery,
  type Hierarchy,
  type Ref,
  type TxOperations,
  type WorkspaceDataId,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { AgentOperation } from '@hcengineering/collaborator-client'
import { Doc as YDoc, encodeStateAsUpdate } from 'yjs'
import { prosemirrorToYXmlFragment } from '@tiptap/y-tiptap'
import { AgentEditor } from '../editor'
import type { AgentActor } from '../access'
import { resolveMentionReferences } from '../mentions'
import type { Context } from '../../context'

const docName = 'workspace|class|document|content'

function person (id: string, name: string): Person {
  const partial: Partial<Person> = {
    _id: id as Ref<Person>,
    _class: contact.class.Person,
    name
  }
  return partial as Person
}

function organization (id: string, name: string): Organization {
  const partial: Partial<Organization> = {
    _id: id as Ref<Organization>,
    _class: contact.class.Organization,
    name
  }
  return partial as Organization
}

function createHierarchy (): Hierarchy {
  const hierarchy: Partial<Hierarchy> = {
    isDerived: (child: Ref<Class<Doc>>, parent: Ref<Class<Doc>>) => child === parent,
    hasMixin: (doc: Doc, mixin: Ref<Class<Doc>>) => Reflect.get(doc, mixin) !== undefined
  }
  return hierarchy as Hierarchy
}

function createActor (findOne: jest.Mock): { actor: AgentActor, close: jest.Mock } {
  const close = jest.fn(async () => {})
  const client: Partial<TxOperations> = {
    getHierarchy: () => createHierarchy(),
    findOne,
    close
  }
  const context: Context = {
    connectionId: 'request',
    wsIds: {
      uuid: 'workspace' as WorkspaceUuid,
      dataId: 'workspace' as WorkspaceDataId,
      url: 'workspace'
    },
    clientFactory: async () => {
      throw new Error('Unused client factory in this fixture')
    }
  }
  const actor: AgentActor = {
    workspace: 'workspace',
    readonly: false,
    context,
    readClientFactory: async () => client as TxOperations
  }
  return { actor, close }
}

describe('mention resolution', () => {
  it('resolves canonical labels, caches duplicate targets and skips non-mention operations', async () => {
    const docs: Doc[] = [person('person-1', 'Example,Alice'), organization('org-1', 'Acme')]
    const findOne = jest.fn(async (classId: Ref<Class<Doc>>, query: DocumentQuery<Doc>) =>
      docs.find((doc) => doc._class === classId && doc._id === query._id)
    )
    const { actor, close } = createActor(findOne)
    const ops: AgentOperation[] = [
      {
        op: 'insert_mention',
        ref: 'a.0',
        offset: 0,
        mention: { id: 'person-1', class: contact.class.Person }
      },
      { op: 'replace_text', ref: 'a.0', search: 'x', replace: 'y' },
      {
        op: 'insert_mention',
        ref: 'a.0',
        offset: 1,
        mention: { id: 'person-1', class: contact.class.Person }
      },
      {
        op: 'insert_mention',
        ref: 'a.0',
        offset: 2,
        mention: { id: 'org-1', class: contact.class.Organization }
      }
    ]

    const result = await resolveMentionReferences(actor, ops)

    expect(result.get(0)).toEqual({
      id: 'person-1',
      objectclass: contact.class.Person,
      label: 'Alice Example'
    })
    expect(result.get(2)).toEqual(result.get(0))
    expect(result.get(3)).toEqual({ id: 'org-1', objectclass: contact.class.Organization, label: 'Acme' })
    expect(result.has(1)).toBe(false)
    expect(findOne).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('supports an Employee mixin target and rejects non-employees', async () => {
    const employee = person('employee-1', 'Example,Bob')
    Reflect.set(employee, contact.mixin.Employee, { active: true })
    const notEmployee = person('person-2', 'Example,Carol')
    const findOne = jest.fn(async (_classId: Ref<Class<Doc>>, query: DocumentQuery<Doc>) =>
      query._id === employee._id ? employee : notEmployee
    )
    const { actor, close } = createActor(findOne)

    const resolved = await resolveMentionReferences(actor, [
      {
        op: 'insert_mention',
        ref: 'a.0',
        offset: 0,
        mention: { id: employee._id, class: contact.mixin.Employee }
      }
    ])
    expect(resolved.get(0)).toEqual({
      id: employee._id,
      objectclass: contact.class.Person,
      label: 'Bob Example'
    })
    expect(findOne).toHaveBeenCalledWith(contact.class.Person, { _id: employee._id })

    await expect(
      resolveMentionReferences(actor, [
        {
          op: 'insert_mention',
          ref: 'a.0',
          offset: 0,
          mention: { id: notEmployee._id, class: contact.mixin.Employee }
        }
      ])
    ).rejects.toMatchObject({ opIndex: 0, code: 'FORBIDDEN' })
    expect(close).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['unsupported class', 'document:class:Document', 'FORBIDDEN'],
    ['unavailable target', contact.class.Person, 'FORBIDDEN'],
    ['empty label', contact.class.Person, 'INVALID_OPERATION'],
    ['invalid id', contact.class.Person, 'INVALID_OPERATION']
  ])('rejects %s with its operation index', async (kind, classId, code) => {
    const doc = kind === 'empty label' ? person('person-1', '   ') : person('person-1', 'Example,Alice')
    const findOne = jest.fn(async () => (kind === 'unavailable target' ? undefined : doc))
    const { actor, close } = createActor(findOne)
    const ops: AgentOperation[] = [
      {
        op: 'insert_mention',
        ref: 'a.0',
        offset: 0,
        mention: { id: kind === 'invalid id' ? ' ' : 'person-1', class: classId }
      }
    ]

    await expect(resolveMentionReferences(actor, ops)).rejects.toEqual(expect.objectContaining({ opIndex: 0, code }))
    expect(close).toHaveBeenCalledTimes(1)
  })
})

it('inserts a resolved mention through the live editor and persists it in Yjs', () => {
  const editor = new AgentEditor()
  const doc = new YDoc({ gc: false })
  try {
    const node = editor.awareness.schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] }]
    })
    prosemirrorToYXmlFragment(node, doc.getXmlFragment('content'))
    const paragraph = editor.outline(doc, docName).rows[0].ref
    const operations: AgentOperation[] = [
      {
        op: 'insert_mention',
        ref: paragraph,
        offset: 5,
        mention: { id: 'person-1', class: contact.class.Person }
      }
    ]
    const mentions = new Map([[0, { id: 'person-1', objectclass: contact.class.Person, label: 'Alice Example' }]])
    const result = editor.apply(doc, docName, operations, {}, mentions)
    expect(result).toMatchObject({ ok: true, results: [{ opIndex: 0, ref: paragraph }] })
    expect(editor.read(doc, docName, paragraph).node.content).toEqual([
      { type: 'text', text: 'Hello' },
      {
        type: 'reference',
        attrs: {
          id: 'person-1',
          objectclass: contact.class.Person,
          label: 'Alice Example',
          fixed: null
        }
      },
      { type: 'text', text: ' world' }
    ])
    expect(encodeStateAsUpdate(doc).length).toBeGreaterThan(0)
  } finally {
    doc.destroy()
  }
})

it('fails the batch without changes when a mention target is not resolved', () => {
  const editor = new AgentEditor()
  const doc = new YDoc({ gc: false })
  try {
    const node = editor.awareness.schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
    })
    prosemirrorToYXmlFragment(node, doc.getXmlFragment('content'))
    const paragraph = editor.outline(doc, docName).rows[0].ref
    const before = encodeStateAsUpdate(doc)
    const result = editor.apply(
      doc,
      docName,
      [
        {
          op: 'insert_mention',
          ref: paragraph,
          offset: 0,
          mention: { id: 'person-1', class: contact.class.Person }
        }
      ],
      {}
    )
    expect(result).toMatchObject({
      ok: false,
      error: { opIndex: 0, code: 'INVALID_OPERATION', outcome: 'not_applied', retryable: false }
    })
    expect(encodeStateAsUpdate(doc)).toEqual(before)
  } finally {
    doc.destroy()
  }
})
