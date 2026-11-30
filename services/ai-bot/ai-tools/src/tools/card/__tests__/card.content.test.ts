//
// Copyright © 2026 TraceX.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//

import { type PlatformContext } from '@hcengineering/ai-core'
import card, { type Card, type CardSpace, type MasterTag } from '@hcengineering/card'
import core, {
  ClassifierKind,
  Hierarchy,
  TxFactory,
  type AnyAttribute,
  type Class,
  type Data,
  type Doc,
  type Ref
} from '@hcengineering/core'
import { type IntlString } from '@hcengineering/platform'

import { cardCreateTool } from '../card.create'
import { cardGetTool } from '../card.get'
import { cardListMasterTagsTool } from '../card.master_tag_list'
import { cardMasterTagDetailsTool } from '../card.master_tag_details'
import { cardUpdateTool } from '../card.update'
import { decodeAgentDocument } from '../../shared/collaborative-document'
import { attributesForOwner } from '../utils'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: jest.fn(async (label) => label)
}))

jest.mock('@hcengineering/text', () => ({
  htmlToMarkup: jest.fn((html) => html),
  isEmptyMarkup: jest.fn((markup) => markup === undefined || markup === ''),
  jsonToHTML: jest.fn((json) => json.html),
  markupToJSON: jest.fn((markup) => ({ html: markup }))
}))

const masterTagId = 'master-tag' as any
const tagId = 'tag-id' as any
const spaceId = 'space-id' as any
const rootTypeId = 'root-type' as Ref<MasterTag>
const intermediateTypeId = 'intermediate-type' as Ref<MasterTag>
const subtypeId = 'subtype' as Ref<MasterTag>
const removedSubtypeId = 'removed-subtype' as Ref<MasterTag>
const otherRootTypeId = 'other-root-type' as Ref<MasterTag>
const otherSubtypeId = 'other-subtype' as Ref<MasterTag>

describe('card collaborative content tools', () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it('returns card content as top-level HTML and filters collaborative attributes', async () => {
    const doc = createCard({ content: 'content-ref' as any })
    const context = createContext({ doc })

    context.collaborator.getMarkup.mockResolvedValue('<p>Card content</p>')

    const result = await cardGetTool.execute({ cardId: doc._id }, context as any)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output.content).toBe('<p>Card content</p>')
      expect(result.output.collaborativeFields.map((field) => field.key)).toEqual(['content', 'collab'])
      expect(decodeAgentDocument(result.output.collaborativeFields[0].docName)).toEqual({
        objectClass: doc._class,
        objectId: doc._id,
        objectAttr: 'content'
      })
      expect(result.output.attributes).toEqual([{ key: 'plain', label: 'Plain', value: 'plain-value' }])
      expect((result.output.tags[0] as any).attributes).toEqual([
        { key: 'tagPlain', label: 'Tag plain', value: 'tag-value' }
      ])
    }
    expect(context.collaborator.getMarkup).toHaveBeenCalledWith(
      { objectClass: masterTagId, objectId: doc._id, objectAttr: 'content' },
      'content-ref'
    )
  })

  it('creates collaborator content and stores returned ref on card create', async () => {
    const context = createContext()
    context.collaborator.createMarkup.mockResolvedValue('created-content-ref')

    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        title: 'New card',
        content: '<p>Hello</p>'
      },
      context as any
    )

    expect(result.ok).toBe(true)
    const createdId = result.ok ? result.output.id : undefined
    expect(context.collaborator.createMarkup).toHaveBeenCalledWith(
      { objectClass: masterTagId, objectId: createdId, objectAttr: 'content' },
      '<p>Hello</p>'
    )
    expect(context.client.createDoc).toHaveBeenCalledWith(
      masterTagId,
      spaceId,
      expect.objectContaining({ title: 'New card', content: 'created-content-ref' }),
      createdId
    )
  })

  it('keeps an empty content ref when creating without content', async () => {
    const context = createContext()

    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        title: 'Empty card'
      },
      context as any
    )

    expect(result.ok).toBe(true)
    const createdId = result.ok ? result.output.id : undefined
    expect(context.collaborator.createMarkup).not.toHaveBeenCalled()
    expect(context.client.createDoc).toHaveBeenCalledWith(
      masterTagId,
      spaceId,
      expect.objectContaining({ title: 'Empty card', content: '' }),
      createdId
    )
  })

  it('updates existing collaborator content', async () => {
    const doc = createCard({ content: 'content-ref' as any })
    const context = createContext({ doc })

    const result = await cardUpdateTool.execute(
      {
        cardId: doc._id,
        content: '<p>Updated</p>'
      },
      context as any
    )

    expect(result.ok).toBe(true)
    expect(context.collaborator.updateMarkup).toHaveBeenCalledWith(
      { objectClass: masterTagId, objectId: doc._id, objectAttr: 'content' },
      '<p>Updated</p>'
    )
    expect(context.client.diffUpdate).toHaveBeenCalledWith(doc, {})
  })

  it('creates and saves content ref when updating a card with empty content ref', async () => {
    const doc = createCard({ content: '' as any })
    const context = createContext({ doc })
    context.collaborator.createMarkup.mockResolvedValue('new-content-ref')

    const result = await cardUpdateTool.execute(
      {
        cardId: doc._id,
        content: '<p>Created later</p>'
      },
      context as any
    )

    expect(result.ok).toBe(true)
    expect(context.collaborator.createMarkup).toHaveBeenCalledWith(
      { objectClass: masterTagId, objectId: doc._id, objectAttr: 'content' },
      '<p>Created later</p>'
    )
    expect(context.client.diffUpdate).toHaveBeenCalledWith(doc, { content: 'new-content-ref' })
  })

  it('rejects collaborative attribute keys in create and update attributes', async () => {
    const doc = createCard()
    const context = createContext({ doc })

    const createResult = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        title: 'Invalid card',
        attributes: [{ key: 'collab', value: '<p>Unsupported</p>' }]
      },
      context as any
    )
    const updateResult = await cardUpdateTool.execute(
      {
        cardId: doc._id,
        attributes: [{ key: 'collab', value: '<p>Unsupported</p>' }]
      },
      context as any
    )

    expect(createResult.ok).toBe(false)
    expect(updateResult.ok).toBe(false)
    expect(context.client.createDoc).not.toHaveBeenCalled()
    expect(context.client.diffUpdate).not.toHaveBeenCalled()
  })

  it('filters collaborative attributes from attributesForOwner', () => {
    const context = createContext()

    expect(attributesForOwner(context as any, masterTagId, false, true).map((attr) => attr.name)).toEqual(['plain'])
    expect(attributesForOwner(context as any, tagId, false, true).map((attr) => attr.name)).toEqual(['tagPlain'])
  })
})

describe('card subtype tools', () => {
  it('discovers and creates a subtype with its own and inherited fields when only its root is enabled', async () => {
    const { context, createDoc } = createSubtypeContext()

    const list = await cardListMasterTagsTool.execute({ spaceId }, context)
    const details = await cardMasterTagDetailsTool.execute({ masterTagId: subtypeId }, context)

    expect(list.ok && list.output.types.map((type) => type.id)).toEqual([subtypeId])
    expect(details.ok && details.output.attributes.map((attr) => attr.key)).toEqual(['inherited', 'own'])

    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId: subtypeId,
        title: 'Subtype card',
        attributes: [
          { key: 'own', value: 'Subtype field' },
          { key: 'inherited', value: 'Root field' }
        ]
      },
      context
    )

    expect(result.ok).toBe(true)
    expect(createDoc).toHaveBeenCalledWith(
      subtypeId,
      spaceId,
      expect.objectContaining({ title: 'Subtype card', own: 'Subtype field', inherited: 'Root field' }),
      result.ok && result.output.id
    )
  })

  it.each([removedSubtypeId, otherSubtypeId, rootTypeId, intermediateTypeId])(
    'rejects unavailable type %s',
    async (typeId) => {
      const { context, createDoc } = createSubtypeContext()

      const result = await cardCreateTool.execute({ spaceId, masterTagId: typeId, title: 'Unavailable' }, context)

      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_master_tag_id' } })
      expect(createDoc).not.toHaveBeenCalled()
    }
  )

  it('lists no available types if a space has no enabled roots', async () => {
    const { context } = createSubtypeContext([])

    const result = await cardListMasterTagsTool.execute({ spaceId }, context)

    expect(result).toEqual({ ok: true, output: { types: [] } })
  })
})

function createSubtypeContext (types = [rootTypeId]): { context: PlatformContext, createDoc: jest.Mock } {
  const context = createContext()
  const hierarchy = new Hierarchy()
  const txFactory = new TxFactory(core.account.System)

  const classData: Data<Class<Doc>> = { label: 'Class' as IntlString, kind: ClassifierKind.CLASS }
  const docSubclass: Data<Class<Doc>> = { ...classData, extends: core.class.Doc }
  const classSubclass: Data<Class<Doc>> = { ...classData, extends: core.class.Class }
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, classData, core.class.Doc))
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, docSubclass, core.class.Class))
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, docSubclass, card.class.Card))
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, classSubclass, card.class.MasterTag))

  function addType (id: Ref<MasterTag>, parent: Ref<Class<Doc>>, options: Partial<Data<MasterTag>> = {}): void {
    const data: Data<MasterTag> = { ...classData, extends: parent, label: id as string as IntlString, ...options }
    hierarchy.tx(txFactory.createTxCreateDoc(card.class.MasterTag, core.space.Model, data, id))
  }

  addType(rootTypeId, card.class.Card, { baseType: true })
  addType(intermediateTypeId, rootTypeId, { baseType: true })
  addType(subtypeId, intermediateTypeId)
  addType(removedSubtypeId, rootTypeId, { removed: true })
  addType(otherRootTypeId, card.class.Card)
  addType(otherSubtypeId, otherRootTypeId)

  for (const [owner, name] of [
    [rootTypeId, 'inherited'],
    [subtypeId, 'own']
  ] as const) {
    const data: Data<AnyAttribute> = {
      name,
      label: name as IntlString,
      attributeOf: owner,
      type: { _class: core.class.TypeString }
    }
    hierarchy.tx(txFactory.createTxCreateDoc(core.class.Attribute, core.space.Model, data))
  }

  const typeIds = [rootTypeId, intermediateTypeId, subtypeId, removedSubtypeId, otherRootTypeId, otherSubtypeId]
  const masterTags = typeIds.map((id) => hierarchy.getClass(id))
  const space: Pick<CardSpace, '_id' | 'types'> = { _id: spaceId, types }
  context.hierarchy = hierarchy
  context.client.findAll.mockImplementation(async (clazz) => (clazz === card.class.MasterTag ? masterTags : []))
  context.client.findOne.mockImplementation(async (clazz, query) => {
    if (clazz === card.class.CardSpace && query._id === spaceId) return space
    if (clazz === card.class.MasterTag) return masterTags.find((type) => type._id === query._id)
    return undefined
  })

  const toolContext = context as PlatformContext & TestContext
  return { context: toolContext, createDoc: context.client.createDoc }
}

function createCard (overrides: Partial<Card> = {}): Card {
  return {
    _id: 'card-id',
    _class: masterTagId,
    space: spaceId,
    title: 'Card title',
    rank: '',
    blobs: {},
    parentInfo: [],
    plain: 'plain-value',
    content: '' as any,
    ...overrides
  } as unknown as Card
}

type TestContext = Omit<PlatformContext, 'client' | 'collaborator'> & {
  client: Record<string, jest.Mock>
  collaborator: {
    createMarkup: jest.Mock
    getMarkup: jest.Mock
    updateMarkup: jest.Mock
  }
}

function createContext ({ doc = createCard() }: { doc?: Card } = {}): TestContext {
  const attributes = new Map<string, any>([
    ['content', createAttribute('content', 'Content', core.class.TypeCollaborativeDoc, masterTagId)],
    ['plain', createAttribute('plain', 'Plain', core.class.TypeString, masterTagId)],
    ['collab', createAttribute('collab', 'Collaborative', core.class.TypeCollaborativeDoc, masterTagId)]
  ])
  const tagAttributes = new Map<string, any>([
    ['tagPlain', createAttribute('tagPlain', 'Tag plain', core.class.TypeString, tagId)],
    ['tagCollab', createAttribute('tagCollab', 'Tag collaborative', core.class.TypeCollaborativeDoc, tagId)]
  ])
  const tag = { _id: tagId, label: 'Tag' }
  const space = { _id: spaceId, name: 'Space', types: [masterTagId] }
  const masterTag = { _id: masterTagId, label: 'Master tag', kind: ClassifierKind.CLASS }

  const hierarchy = {
    as: jest.fn(() => ({ tagPlain: 'tag-value', tagCollab: 'tag-collab-ref' })),
    classHierarchyMixin: jest.fn(() => undefined),
    getAllAttributes: jest.fn(() => attributes),
    getAncestors: jest.fn(() => [masterTagId, card.class.Card]),
    getBaseClass: jest.fn(() => masterTagId),
    getClass: jest.fn((id: string) => ({ _id: id, label: id === tagId ? 'Tag' : 'Master tag' })),
    getOwnAttributes: jest.fn(() => tagAttributes),
    hasMixin: jest.fn((_doc, mixin) => mixin === tagId),
    isDerived: jest.fn((value, base) => value === base || (value === masterTagId && base === card.class.Card)),
    isMixin: jest.fn((id) => id === tagId)
  }

  const client = {
    createDoc: jest.fn(),
    createMixin: jest.fn(),
    diffUpdate: jest.fn(),
    findAll: jest.fn(async (clazz) => (clazz === card.class.Tag ? [tag] : [])),
    findOne: jest.fn(async (clazz) => {
      if (clazz === card.class.Card) return doc
      if (clazz === card.class.CardSpace) return space
      if (clazz === card.class.MasterTag) return masterTag
      if (clazz === card.class.Tag) return tag
      return undefined
    }),
    getHierarchy: jest.fn(() => hierarchy),
    getModel: jest.fn(() => ({})),
    updateMixin: jest.fn()
  }

  return {
    client,
    collaborator: {
      createMarkup: jest.fn(),
      getMarkup: jest.fn(),
      updateMarkup: jest.fn()
    },
    ctx: {
      warn: jest.fn()
    },
    hierarchy,
    model: {},
    rawToken: 'raw-token',
    storage: {},
    token: {},
    workspace: 'workspace'
  } as any
}

function createAttribute (name: string, label: string, typeClass: string, attributeOf: string): any {
  return {
    name,
    label,
    attributeOf,
    type: {
      _class: typeClass
    }
  }
}
