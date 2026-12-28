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

import { type PlatformContext } from '@hcengineering/ai-core'
import contact, { type Organization, type Person } from '@hcengineering/contact'
import {
  type Class,
  type Doc,
  type DocumentQuery,
  type Hierarchy,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import { MarkupNodeType, markupToJSON, type MarkupNode } from '@hcengineering/text-core'
import { messageMarkup } from '../../chat/messages'
import { htmlToCollaborativeMarkup } from '../collaborative-content'
import { MentionError, createMentionResolver, hasMarkupReferences, resolveMarkupMentions } from '../mentions'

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

function createContext (docs: Doc[]): { ctx: PlatformContext, findOne: jest.Mock } {
  const hierarchy: Partial<Hierarchy> = {
    isDerived: (child: Ref<Class<Doc>>, parent: Ref<Class<Doc>>) => child === parent,
    hasMixin: (doc: Doc, mixin: Ref<Class<Doc>>) => Reflect.get(doc, mixin) !== undefined
  }
  const findOne = jest.fn(async (classId: Ref<Class<Doc>>, query: DocumentQuery<Doc>) =>
    docs.find((doc) => doc._class === classId && doc._id === query._id)
  )
  const client: Partial<TxOperations> = {
    findOne: findOne as unknown as TxOperations['findOne']
  }
  const partial: Partial<PlatformContext> = {
    hierarchy: hierarchy as Hierarchy,
    client: client as TxOperations
  }
  return { ctx: partial as PlatformContext, findOne }
}

describe('mention resolution', () => {
  it('resolves canonical labels for Person and Organization and caches duplicate targets', async () => {
    const docs: Doc[] = [person('person-1', 'Example,Alice'), organization('org-1', 'Acme')]
    const { ctx, findOne } = createContext(docs)
    const resolver = createMentionResolver(ctx)

    expect(await resolver.resolve({ id: 'person-1', class: contact.class.Person })).toEqual({
      id: 'person-1',
      objectclass: contact.class.Person,
      label: 'Alice Example'
    })
    expect(await resolver.resolve({ id: 'person-1', class: contact.class.Person })).toEqual({
      id: 'person-1',
      objectclass: contact.class.Person,
      label: 'Alice Example'
    })
    expect(await resolver.resolve({ id: 'org-1', class: contact.class.Organization })).toEqual({
      id: 'org-1',
      objectclass: contact.class.Organization,
      label: 'Acme'
    })
    expect(findOne).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['unsupported class', 'document:class:Document'],
    ['unavailable target', contact.class.Person],
    ['invalid target', contact.class.Person]
  ])('rejects %s targets', async (kind, classId) => {
    const docs: Doc[] = [person('person-1', 'Example,Alice')]
    const { ctx } = createContext(kind === 'unavailable target' ? [] : docs)
    const target =
      kind === 'invalid target' ? { id: ' ', class: contact.class.Person } : { id: 'person-1', class: classId }
    await expect(createMentionResolver(ctx).resolve(target)).rejects.toBeInstanceOf(MentionError)
  })

  it('normalizes labels in markup trees and detects reference nodes', async () => {
    const { ctx } = createContext([person('person-1', 'Example,Alice')])
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [
            {
              type: MarkupNodeType.reference,
              attrs: {
                id: 'person-1',
                objectclass: contact.class.Person,
                label: 'Forged'
              }
            },
            { type: MarkupNodeType.text, text: ' hello' }
          ]
        }
      ]
    }
    expect(hasMarkupReferences(markup)).toBe(true)
    expect(hasMarkupReferences(markup.content![0].content![1])).toBe(false)
    const resolved = await resolveMarkupMentions(ctx, markup)
    expect(resolved.content?.[0]?.content?.[0]?.attrs).toEqual({
      id: 'person-1',
      objectclass: contact.class.Person,
      label: 'Alice Example'
    })
    expect(resolved.content?.[0]?.content?.[1]).toEqual(markup.content?.[0]?.content?.[1])
  })

  it('resolves explicit Markdown mention links and rejects disallowed reference links', async () => {
    const { ctx } = createContext([person('person-1', 'Example,Alice')])
    const markup = await messageMarkup(
      ctx,
      'Hello [Forged](ref://?_class=contact%3Aclass%3APerson&_id=person-1&label=Forged)'
    )
    expect(markupToJSON(markup).content?.[0]?.content).toEqual([
      { type: 'text', text: 'Hello ', marks: [] },
      {
        type: 'reference',
        attrs: {
          id: 'person-1',
          objectclass: contact.class.Person,
          label: 'Alice Example'
        }
      }
    ])
    await expect(
      messageMarkup(ctx, 'Hello [File](ref://?_class=document%3Aclass%3ADocument&_id=doc-1)')
    ).rejects.toMatchObject({ code: 'invalid_mention' })
    await expect(
      messageMarkup(ctx, 'Hello [Here](ref://?_class=contact%3Amixin%3AEmployee&_id=here&label=here)')
    ).rejects.toMatchObject({ code: 'invalid_mention' })
  })

  it('resolves and validates references in HTML collaborative content', async () => {
    const { ctx } = createContext([person('person-1', 'Example,Alice')])
    const html =
      '<p>Check <span data-type="reference" data-id="person-1" ' +
      `data-objectclass="${contact.class.Person}" data-label="Forged">@Forged</span></p>`
    const resolved = markupToJSON(await htmlToCollaborativeMarkup(ctx, html))
    expect(resolved.content?.[0]?.content?.[1]?.attrs).toEqual({
      id: 'person-1',
      objectclass: contact.class.Person,
      label: 'Alice Example'
    })
    await expect(
      htmlToCollaborativeMarkup(
        ctx,
        '<p><span data-type="reference" data-id="doc-1" data-objectclass="document:class:Document"></span></p>'
      )
    ).rejects.toMatchObject({ code: 'invalid_mention' })
  })
})
