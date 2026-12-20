//
// Copyright © 2026 TraceX.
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
import card, { type Card, type CardSpace, type MasterTag } from '@hcengineering/card'
import contact from '@hcengineering/contact'
import core, {
  ClassifierKind,
  Hierarchy,
  TxFactory,
  TxOperations,
  TxProcessor,
  type AnyAttribute,
  type ArrOf,
  type AttachedDoc,
  type Class,
  type Client,
  type Collection,
  type Data,
  type Doc,
  type Enum,
  type EnumOf,
  type MarkupBlobRef,
  type PersonId,
  type Ref,
  type RefTo,
  type Tx,
  type TxResult,
  type TxUpdateDoc
} from '@hcengineering/core'
import platform, { type IntlString, PlatformError, Severity, Status } from '@hcengineering/platform'

import { cardChangeTypeTool } from '../card.change-type'
import { cardCreateTool } from '../card.create'
import { cardGetTool } from '../card.get'
import { cardListMasterTagsTool } from '../card.master_tag_list'
import { cardMasterTagDetailsTool } from '../card.master_tag_details'
import { cardUpdateTool } from '../card.update'
import { objectLookupTool } from '../../object/object.lookup'
import { decodeAgentDocument } from '../../shared/collaborative-document'
import { attributesForOwner } from '../utils'

jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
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
const statusEnumId = 'status-enum' as Ref<Enum>
const targetClassId = contact.class.Person
const targetMixinId = contact.mixin.Employee
const targetId = 'target-id' as Ref<Doc>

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

describe('card Select and Reference writes', () => {
  it.each(['create', 'update'] as const)('saves exact Select values and Reference IDs on %s', async (operation) => {
    const doc = createCard()
    const { context, client } = createFieldContext(doc)
    const attributes = [
      { key: 'status', value: '🟠 High' },
      { key: 'reference', value: targetId }
    ]
    const tags = [{ id: tagId, attributes: [{ key: 'assignee', value: targetId }] }]

    const result =
      operation === 'create'
        ? await cardCreateTool.execute({ spaceId, masterTagId, title: 'New card', attributes, tags }, context)
        : await cardUpdateTool.execute({ cardId: doc._id, attributes, tags }, context)

    expect(result.ok).toBe(true)
    expect(client.findOne).toHaveBeenCalledWith(targetClassId, { _id: targetId })
    expect(client.findOne).toHaveBeenCalledWith(targetMixinId, { _id: targetId })
    const saved = { status: '🟠 High', reference: targetId }
    if (operation === 'create') {
      const id = result.ok && result.output.id
      expect(client.createDoc).toHaveBeenCalledWith(masterTagId, spaceId, expect.objectContaining(saved), id)
      expect(client.createMixin).toHaveBeenCalledWith(id, masterTagId, spaceId, tagId, { assignee: targetId })
    } else {
      expect(client.diffUpdate).toHaveBeenCalledWith(doc, saved)
      expect(client.updateMixin).toHaveBeenCalledWith(doc._id, masterTagId, spaceId, tagId, { assignee: targetId })
    }
  })

  it('resolves the typed Reference name and Select option from metadata before saving', async () => {
    const { context, client } = createFieldContext(createCard())
    const details = await cardMasterTagDetailsTool.execute({ masterTagId }, context)
    if (!details.ok) throw new Error(details.error.message)
    const status = details.output.attributes.find(({ key }) => key === 'status')
    const assignee = details.output.tags[0]?.attributes.find(({ key }) => key === 'assignee')
    if (typeof status?.type !== 'object' || typeof assignee?.type !== 'object') {
      throw new Error('Expected Select and Reference metadata')
    }
    const selected = status.type.values?.find((value) => value.includes('High'))
    const referenceOf = assignee.type.referenceOf
    if (selected === undefined || referenceOf === undefined) throw new Error('Expected stored option and target class')

    const lookup = await objectLookupTool.execute({ classId: referenceOf.id, name: 'Jo Morgan' }, context)
    expect(lookup).toMatchObject({ ok: true, output: { nameMatch: 'unique', results: [{ id: targetId }] } })
    if (!lookup.ok || lookup.output.nameMatch !== 'unique') throw new Error('Expected an unambiguous Reference')
    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        title: 'Task for Jo Morgan',
        attributes: [{ key: status.key, value: selected }],
        tags: [
          { id: details.output.tags[0].id, attributes: [{ key: assignee.key, value: lookup.output.results[0].id }] }
        ]
      },
      context
    )
    expect(result.ok).toBe(true)
    expect(client.createMixin).toHaveBeenCalledWith(result.ok && result.output.id, masterTagId, spaceId, tagId, {
      assignee: targetId
    })
  })

  it('reports absent and ambiguous names and detects multiple matches even with limit 1', async () => {
    const { context, client } = createFieldContext(createCard(), true)
    const missing = await objectLookupTool.execute({ classId: targetMixinId, name: 'Someone Else' }, context)
    const ambiguous = await objectLookupTool.execute({ classId: targetMixinId, name: 'Jo Morgan', limit: 1 }, context)

    expect(missing).toEqual({ ok: true, output: { nameMatch: 'none', results: [] } })
    expect(ambiguous).toMatchObject({ ok: true, output: { nameMatch: 'ambiguous', results: [{ id: targetId }] } })
    expect(client.findAll).toHaveBeenCalledWith(
      targetMixinId,
      { name: { $in: expect.arrayContaining(['Morgan,Jo']) } },
      expect.objectContaining({ limit: 2, total: true })
    )

    const findAll = client.findAll.getMockImplementation()
    client.findAll.mockImplementation(async (classId, query, options) => {
      const docs = await findAll?.(classId, query, options)
      return query.name === undefined ? docs : Object.assign(docs.slice(0, 1), { total: 2 })
    })
    const partial = await objectLookupTool.execute({ classId: targetMixinId, name: 'Jo Morgan' }, context)
    expect(partial).toMatchObject({ ok: true, output: { nameMatch: 'ambiguous', results: [{ id: targetId }] } })
  })

  it('validates array items and keeps null as a clear operation for optional Reference fields', async () => {
    const doc = createCard()
    const { context, client } = createFieldContext(doc)
    const attributes = context.hierarchy.getAllAttributes(masterTagId)
    const statuses = attributes.get('statuses')
    if (statuses === undefined) throw new Error('Missing statuses test attribute')
    const requiredStatuses: AnyAttribute = { ...statuses, required: true }
    attributes.set('statuses', requiredStatuses)

    const details = await cardMasterTagDetailsTool.execute({ masterTagId }, context)
    if (!details.ok) throw new Error(details.error.message)
    const metadata = new Map(details.output.attributes.map((attr) => [attr.key, attr]))
    expect(metadata.get('statuses')).toMatchObject({ required: false, nullable: false })
    expect(metadata.get('reference')).toMatchObject({ required: false, nullable: true })
    expect(metadata.get('statuses')).not.toHaveProperty('requiredOnCreate')

    const clearRequired = await cardUpdateTool.execute(
      { cardId: doc._id, attributes: [{ key: 'statuses', value: null }] },
      context
    )
    expect(clearRequired).toMatchObject({
      ok: false,
      error: { details: { key: 'statuses', reason: 'expected_array' } }
    })

    const invalid = await cardUpdateTool.execute(
      { cardId: doc._id, attributes: [{ key: 'statuses', value: ['Low', 'Unknown'] }] },
      context
    )
    expect(invalid).toMatchObject({
      ok: false,
      error: { details: { key: 'statuses', reason: 'invalid_select_option', index: 1 } }
    })
    expect(client.diffUpdate).not.toHaveBeenCalled()

    const result = await cardUpdateTool.execute(
      {
        cardId: doc._id,
        attributes: [
          { key: 'statuses', value: ['Low'] },
          { key: 'reference', value: null }
        ]
      },
      context
    )
    expect(result.ok).toBe(true)
    expect(client.diffUpdate).toHaveBeenCalledWith(doc, { statuses: ['Low'], reference: null })
    expect(client.findOne).not.toHaveBeenCalledWith(targetClassId, expect.anything())
  })

  it.each([
    ['status', 'High', 'invalid_select_option'],
    ['reference', 'missing-id', 'reference_not_found'],
    ['reference', 'wrong-class-id', 'reference_not_found'],
    ['assignee', 'wrong-mixin-id', 'reference_not_found']
  ])('rejects invalid %s value %s before any write', async (key, value, reason) => {
    const doc = createCard({ content: 'existing' as Card['content'] })
    const { context, client, collaborator } = createFieldContext(doc)
    const attributes = key === 'assignee' ? [{ key: 'status', value: '🟠 High' }] : [{ key, value }]
    const tags = key === 'assignee' ? [{ id: tagId, attributes: [{ key, value }] }] : []
    const fields = { content: '<p>Unchanged</p>', attributes, tags }

    const create = await cardCreateTool.execute({ spaceId, masterTagId, title: 'New card', ...fields }, context)
    const update = await cardUpdateTool.execute({ cardId: doc._id, title: 'New title', ...fields }, context)

    const error = { ok: false, error: { code: 'invalid_attribute_value', details: { key, reason } } }
    expect(create).toMatchObject(error)
    expect(update).toMatchObject(error)
    expect(collaborator.createMarkup).not.toHaveBeenCalled()
    expect(collaborator.updateMarkup).not.toHaveBeenCalled()
    expect(client.createDoc).not.toHaveBeenCalled()
    expect(client.diffUpdate).not.toHaveBeenCalled()
    expect(client.createMixin).not.toHaveBeenCalled()
    expect(client.updateMixin).not.toHaveBeenCalled()
  })
})

describe('card creation required fields', () => {
  it.each([undefined, '', '  \t  '])('reports a missing title for %p before any write', async (title) => {
    const { context, client, collaborator } = createFieldContext(createCard())

    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        ...(title !== undefined ? { title } : {}),
        content: '<p>Draft content</p>'
      },
      context
    )

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'missing_required_fields', details: { missingFields: [{ key: 'title', label: 'Title' }] } }
    })
    expect(collaborator.createMarkup).not.toHaveBeenCalled()
    expect(client.createDoc).not.toHaveBeenCalled()
  })

  it('reports all empty creation fields and creates with the supplied values on retry', async () => {
    const { context, client, collaborator } = createFieldContext(createCard())
    const attributes = context.hierarchy.getAllAttributes(masterTagId)
    for (const key of ['plain', 'reference', 'statuses']) {
      const attr = attributes.get(key)
      if (attr === undefined) throw new Error(`Missing test attribute ${key}`)
      attributes.set(key, { ...attr, required: true, showInCreate: true })
    }
    collaborator.createMarkup.mockResolvedValue('created-content-ref')

    const args = {
      spaceId,
      masterTagId,
      content: '<p>Keep the original content</p>',
      tags: [{ id: tagId }]
    }
    const result = await cardCreateTool.execute(
      {
        ...args,
        attributes: [
          { key: 'plain', value: '   ' },
          { key: 'reference', value: null },
          { key: 'statuses', value: [] }
        ]
      },
      context
    )

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'missing_required_fields',
        details: {
          missingFields: [
            { key: 'title', label: 'Title' },
            { key: 'plain', label: 'Plain' },
            { key: 'statuses', label: 'Statuses' },
            { key: 'reference', label: 'Reference' }
          ]
        }
      }
    })
    expect(collaborator.createMarkup).not.toHaveBeenCalled()
    expect(client.createDoc).not.toHaveBeenCalled()
    expect(client.createMixin).not.toHaveBeenCalled()

    const created = await cardCreateTool.execute(
      {
        ...args,
        title: 'New card',
        attributes: [
          { key: 'plain', value: 'Supplied value' },
          { key: 'reference', value: targetId },
          { key: 'statuses', value: ['Low'] }
        ]
      },
      context
    )

    expect(created.ok).toBe(true)
    expect(client.createDoc).toHaveBeenCalledWith(
      masterTagId,
      spaceId,
      expect.objectContaining({ title: 'New card', plain: 'Supplied value', content: 'created-content-ref' }),
      created.ok && created.output.id
    )
  })

  it('requires a conditional field only when its checkbox is checked, including its configured default', async () => {
    const { context, client, collaborator } = createFieldContext(createCard())
    const attributes = context.hierarchy.getAllAttributes(masterTagId)
    const plain = attributes.get('plain')
    if (plain === undefined) throw new Error('Missing plain field')
    attributes.set('plain', { ...plain, required: true, showInCreate: true, visibleIf: { related: true } })
    const related = createAttribute('related', 'Related', core.class.TypeBoolean, masterTagId)
    attributes.set('related', { ...related, defaultValue: true })
    collaborator.createMarkup.mockResolvedValue('created-content-ref')
    const args = { spaceId, masterTagId, title: 'New card' }

    await expect(cardCreateTool.execute(args, context)).resolves.toMatchObject({
      ok: false,
      error: { code: 'missing_required_fields', details: { missingFields: [{ key: 'plain', label: 'Plain' }] } }
    })
    await expect(
      cardCreateTool.execute({ ...args, attributes: [{ key: 'related', value: false }] }, context)
    ).resolves.toMatchObject({ ok: true })
    expect(client.createDoc).toHaveBeenCalledTimes(1)
  })

  it('rejects manual values for automation-only fields on create and update', async () => {
    const doc = createCard()
    const { context, client } = createFieldContext(doc)
    const fields = context.hierarchy.getAllAttributes(masterTagId)
    const field = fields.get('plain')
    if (field === undefined) throw new Error('Missing plain field')
    fields.set('plain', { ...field, readonly: true, automationOnly: true })
    const attributes = [{ key: 'plain', value: 'Manual value' }]
    const error = { ok: false, error: { code: 'automation_only_attribute', details: { key: 'plain' } } }

    await expect(
      cardCreateTool.execute({ spaceId, masterTagId, title: 'New card', attributes }, context)
    ).resolves.toMatchObject(error)
    await expect(cardUpdateTool.execute({ cardId: doc._id, attributes }, context)).resolves.toMatchObject(error)
    expect(client.createDoc).not.toHaveBeenCalled()
    expect(client.diffUpdate).not.toHaveBeenCalled()
  })

  it('accepts false and zero, preserves defaults, and skips fields excluded from the create form', async () => {
    const { context, client } = createFieldContext(createCard())
    const attributes = context.hierarchy.getAllAttributes(masterTagId)
    const collection: Collection<AttachedDoc> = {
      _class: core.class.Collection,
      label: 'Collection' as IntlString,
      of: core.class.AttachedDoc
    }
    const fields: Array<[string, AnyAttribute['type']['_class'], Partial<AnyAttribute>]> = [
      ['enabled', core.class.TypeBoolean, { defaultValue: true }],
      ['estimate', core.class.TypeNumber, { defaultValue: 1 }],
      ['defaultEnabled', core.class.TypeBoolean, { defaultValue: false }],
      ['defaultEstimate', core.class.TypeNumber, { defaultValue: 0 }],
      ['hidden', core.class.TypeString, { hidden: true, defaultValue: 'internal' }],
      ['readonly', core.class.TypeString, { readonly: true }],
      ['notInCreate', core.class.TypeString, { showInCreate: false }],
      ['collection', collection._class, { type: collection }],
      ['optional', core.class.TypeString, { required: false }],
      ['title', core.class.TypeString, { required: false }]
    ]
    for (const [key, type, options] of fields) {
      const attr: AnyAttribute = {
        ...createAttribute(key, key, type, masterTagId),
        required: true,
        showInCreate: true,
        ...options
      }
      attributes.set(key, attr)
    }

    const details = await cardMasterTagDetailsTool.execute({ masterTagId }, context)
    if (!details.ok) throw new Error(details.error.message)
    const metadata = new Map(details.output.attributes.map((attr) => [attr.key, attr]))
    expect(metadata.get('title')).toMatchObject({ required: true, nullable: false })
    expect(metadata.get('defaultEnabled')).toMatchObject({
      required: true,
      defaultValue: false
    })
    expect(metadata.get('defaultEstimate')).toMatchObject({ required: true, defaultValue: 0 })
    expect(metadata.get('notInCreate')).toMatchObject({ required: false })
    expect(metadata.get('optional')).toMatchObject({ required: false, nullable: true })
    expect(metadata.get('optional')).not.toHaveProperty('defaultValue')

    const result = await cardCreateTool.execute(
      {
        spaceId,
        masterTagId,
        title: 'New card',
        attributes: [
          { key: 'enabled', value: false },
          { key: 'estimate', value: 0 },
          { key: 'title', value: ' ' }
        ]
      },
      context
    )

    expect(result).toMatchObject({
      ok: true,
      output: {
        appliedDefaults: [
          { key: 'defaultEnabled', value: false },
          { key: 'defaultEstimate', value: 0 }
        ]
      }
    })
    expect(client.createDoc).toHaveBeenCalledWith(
      masterTagId,
      spaceId,
      expect.objectContaining({
        title: 'New card',
        enabled: false,
        estimate: 0,
        defaultEnabled: false,
        defaultEstimate: 0
      }),
      result.ok && result.output.id
    )
  })
})

function createFieldContext (
  doc: Card,
  duplicate = false
): { context: PlatformContext, client: TestContext['client'], collaborator: TestContext['collaborator'] } {
  const fixture = createContext({ doc })
  const status: EnumOf = { _class: core.class.EnumOf, label: 'Status' as IntlString, of: statusEnumId }
  const statuses: ArrOf<string> = { _class: core.class.ArrOf, label: 'Statuses' as IntlString, of: status }
  const reference: RefTo<Doc> = { _class: core.class.RefTo, label: 'Reference' as IntlString, to: targetClassId }
  const assignee: RefTo<Doc> = { _class: core.class.RefTo, label: 'Assignee' as IntlString, to: targetMixinId }
  const attributes = fixture.hierarchy.getAllAttributes(masterTagId)
  const tagAttributes = fixture.hierarchy.getOwnAttributes(tagId)
  attributes.set('status', { ...createAttribute('status', 'Status', status._class, masterTagId), type: status })
  attributes.set('statuses', {
    ...createAttribute('statuses', 'Statuses', statuses._class, masterTagId),
    type: statuses
  })
  attributes.set('reference', {
    ...createAttribute('reference', 'Reference', reference._class, masterTagId),
    type: reference
  })
  tagAttributes.set('assignee', { ...createAttribute('assignee', 'Assignee', assignee._class, tagId), type: assignee })
  const model = {
    findObject: (id: Ref<Enum>) => (id === statusEnumId ? { enumValues: ['🟠 High', 'Low'] } : undefined)
  }
  fixture.model = model as PlatformContext['model']
  const employee = { _id: targetId, _class: targetClassId, name: 'Morgan,Jo', space: spaceId, [targetMixinId]: {} }
  const employees = duplicate ? [employee, { ...employee, _id: 'duplicate-id' as Ref<Doc> }] : [employee]
  const findAll = fixture.client.findAll.getMockImplementation()
  fixture.client.findAll.mockImplementation(async (clazz, query, options) => {
    if (clazz === targetMixinId) {
      return employees.filter((employee) => query.name?.$in.includes(employee.name)).slice(0, options.limit)
    }
    return await findAll?.(clazz, query, options)
  })
  const findOne = fixture.client.findOne.getMockImplementation()
  fixture.client.findOne.mockImplementation(async (clazz, query) => {
    if (clazz === targetMixinId || clazz === targetClassId) {
      if (query._id === targetId) return employee
      // Deliberately return nonmatching documents to exercise type checks at the write boundary.
      if (query._id === 'wrong-class-id') return { _id: query._id, _class: masterTagId }
      if (query._id === 'wrong-mixin-id') return { _id: query._id, _class: targetClassId }
      return undefined
    }
    return await findOne?.(clazz, query)
  })
  jest.spyOn(fixture.hierarchy, 'isMixin').mockImplementation((id) => id === tagId || id === targetMixinId)
  jest
    .spyOn(fixture.hierarchy, 'getBaseClass')
    .mockImplementation((id) => (id === targetMixinId ? targetClassId : masterTagId))
  jest
    .spyOn(fixture.hierarchy, 'hasMixin')
    .mockImplementation(
      (target, mixin) =>
        (mixin === tagId && target._id === doc._id) || (mixin === targetMixinId && target._id === targetId)
    )
  return {
    context: fixture as PlatformContext & TestContext,
    client: fixture.client,
    collaborator: fixture.collaborator
  }
}

describe('card subtype tools', () => {
  it('requires an inherited create field on a subtype', async () => {
    const { context, createDoc } = createSubtypeContext()

    const result = await cardCreateTool.execute({ spaceId, masterTagId: subtypeId, title: 'Subtype card' }, context)

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'missing_required_fields',
        details: { missingFields: [{ key: 'inherited', label: 'inherited' }] }
      }
    })
    expect(createDoc).not.toHaveBeenCalled()
  })

  it('discovers and creates a subtype with its own and inherited fields when only its root is enabled', async () => {
    const { context, createDoc } = createSubtypeContext()

    const list = await cardListMasterTagsTool.execute({ spaceId }, context)
    const details = await cardMasterTagDetailsTool.execute({ masterTagId: subtypeId }, context)

    expect(list.ok && list.output.types.map((type) => type.id)).toEqual([subtypeId])
    expect(details.ok && details.output.attributes).toMatchObject([
      { key: 'inherited', required: true },
      { key: 'own', required: false }
    ])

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

describe('card type changes', () => {
  it('changes to a subtype and back using one update per change from the MCP user', async () => {
    const doc = createCard({ _class: rootTypeId, content: 'card-content' as MarkupBlobRef })
    const { context, tx, user } = createTypeChangeContext(doc)
    addTypeChangeField(context.hierarchy, subtypeId, 'defaulted', 'Defaulted', { defaultValue: 'default' })

    const result = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: subtypeId }, context)

    expect(result).toEqual({
      ok: true,
      output: { id: doc._id, previousMasterTagId: rootTypeId, masterTagId: subtypeId, changed: true }
    })
    expect(tx).toHaveBeenCalledTimes(1)
    expect(tx).toHaveBeenCalledWith(
      expect.objectContaining({
        _class: core.class.TxUpdateDoc,
        objectClass: rootTypeId,
        objectId: doc._id,
        objectSpace: spaceId,
        modifiedBy: user,
        operations: { _class: subtypeId, defaulted: 'default' }
      })
    )

    const repeated = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: subtypeId }, context)
    expect(repeated).toEqual({
      ok: true,
      output: { id: doc._id, previousMasterTagId: subtypeId, masterTagId: subtypeId, changed: false }
    })
    expect(tx).toHaveBeenCalledTimes(1)

    const returned = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: rootTypeId }, context)
    expect(returned).toEqual({
      ok: true,
      output: { id: doc._id, previousMasterTagId: subtypeId, masterTagId: rootTypeId, changed: true }
    })
    expect(tx).toHaveBeenCalledTimes(2)
    expect(tx.mock.calls[1][0]).toMatchObject({ objectClass: subtypeId, operations: { _class: rootTypeId } })
    expect(doc).toMatchObject({ _class: rootTypeId, defaulted: 'default', content: 'card-content' })
  })

  it('maps renamed fields and preserves values already defined under the same key', async () => {
    const doc = createCard({ _class: subtypeId })
    const values: Record<string, unknown> = {
      estimate: 0,
      original: 'from source',
      renamed: 'previous target value',
      optional: null,
      sourceOnly: 'retained'
    }
    Object.assign(doc, values)
    const { context, tx } = createTypeChangeContext(doc, [rootTypeId, otherRootTypeId])
    const { hierarchy } = context
    const numberType: AnyAttribute['type'] = { _class: core.class.TypeNumber, label: core.string.Number }
    addTypeChangeField(hierarchy, subtypeId, 'estimate', 'Estimate', { type: numberType })
    addTypeChangeField(hierarchy, subtypeId, 'original', 'Shared label')
    addTypeChangeField(hierarchy, subtypeId, 'sourceOnly', 'Source only')
    addTypeChangeField(hierarchy, otherSubtypeId, 'estimate', 'Estimate', { type: numberType, defaultValue: 9 })
    addTypeChangeField(hierarchy, otherSubtypeId, 'duplicateEstimate', 'Estimate', { type: numberType })
    addTypeChangeField(hierarchy, otherSubtypeId, 'incompatible', 'Shared label', { type: numberType })
    addTypeChangeField(hierarchy, otherSubtypeId, 'renamed', 'Shared label', { defaultValue: 'unused default' })
    addTypeChangeField(hierarchy, otherSubtypeId, 'optional', 'Optional', { defaultValue: 'unused default' })

    const result = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: otherSubtypeId }, context)

    expect(result.ok).toBe(true)
    expect(tx).toHaveBeenCalledTimes(1)
    const transaction = tx.mock.calls[0][0] as TxUpdateDoc<Card>
    expect(transaction.operations).toEqual({ _class: otherSubtypeId, renamed: 'from source' })
    expect(doc).toMatchObject({ estimate: 0, optional: null, sourceOnly: 'retained' })
  })

  it.each([{ readonly: true }, { isLatest: false }])(
    'rejects readonly or historical cards before writing (%j)',
    async (overrides) => {
      const doc = createCard({ _class: rootTypeId, ...overrides })
      const { context, tx } = createTypeChangeContext(doc)

      const result = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: subtypeId }, context)

      expect(result).toMatchObject({ ok: false, error: { code: 'readonly_card' } })
      expect(tx).not.toHaveBeenCalled()
    }
  )

  it.each([removedSubtypeId, otherSubtypeId, intermediateTypeId, 'unknown-type'])(
    'rejects invalid targets before writing (%s)',
    async (masterTagId) => {
      const doc = createCard({ _class: rootTypeId })
      const { context, tx } = createTypeChangeContext(doc)

      const result = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId }, context)

      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_master_tag_id' } })
      expect(tx).not.toHaveBeenCalled()
    }
  )

  it('reports the server permission denial for the MCP user', async () => {
    const doc = createCard({ _class: rootTypeId })
    const { context, tx } = createTypeChangeContext(doc)
    tx.mockRejectedValueOnce(new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {})))

    const result = await cardChangeTypeTool.execute({ cardId: doc._id, masterTagId: subtypeId }, context)

    expect(result).toMatchObject({ ok: false, error: { code: 'permission_denied' } })
    expect(tx).toHaveBeenCalledTimes(1)
    expect(doc._class).toBe(rootTypeId)
  })
})

function addTypeChangeField (
  hierarchy: Hierarchy,
  owner: Ref<MasterTag>,
  name: string,
  label: string,
  options: Partial<Data<AnyAttribute>> = {}
): void {
  const data: Data<AnyAttribute> = {
    name,
    label: label as IntlString,
    attributeOf: owner,
    type: { _class: core.class.TypeString },
    ...options
  }
  hierarchy.tx(new TxFactory(core.account.System).createTxCreateDoc(core.class.Attribute, core.space.Model, data))
}

function createTypeChangeContext (
  doc: Card,
  types?: Ref<MasterTag>[]
): { context: PlatformContext, tx: jest.Mock<Promise<TxResult>, [Tx]>, user: PersonId } {
  const { context } = createSubtypeContext(types, doc)
  const user = 'mcp-user' as PersonId
  const tx = jest.fn(async (tx: Tx): Promise<TxResult> => {
    TxProcessor.applyUpdate(doc, (tx as TxUpdateDoc<Card>).operations)
    return {}
  })
  const transport: Pick<Client, 'findOne' | 'tx'> = {
    findOne: async (clazz, query, options) => await context.client.findOne(clazz, query, options),
    tx
  }
  return { context: { ...context, client: new TxOperations(transport as Client, user) }, tx, user }
}

function createSubtypeContext (types = [rootTypeId], doc?: Card): { context: PlatformContext, createDoc: jest.Mock } {
  const context = createContext()
  const hierarchy = new Hierarchy()
  const txFactory = new TxFactory(core.account.System)

  const classData: Data<Class<Doc>> = { label: 'Class' as IntlString, kind: ClassifierKind.CLASS }
  const docSubclass: Data<Class<Doc>> = { ...classData, extends: core.class.Doc }
  const classSubclass: Data<Class<Doc>> = { ...classData, extends: core.class.Class }
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, classData, core.class.Doc))
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, docSubclass, core.class.Class))
  hierarchy.tx(txFactory.createTxCreateDoc(core.class.Class, core.space.Model, docSubclass, core.class.AttachedDoc))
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
      type: { _class: core.class.TypeString },
      required: name === 'inherited',
      showInCreate: true
    }
    hierarchy.tx(txFactory.createTxCreateDoc(core.class.Attribute, core.space.Model, data))
  }

  const typeIds = [rootTypeId, intermediateTypeId, subtypeId, removedSubtypeId, otherRootTypeId, otherSubtypeId]
  const masterTags = typeIds.map((id) => hierarchy.getClass(id))
  const space: Pick<CardSpace, '_id' | 'types'> = { _id: spaceId, types }
  context.hierarchy = hierarchy
  context.client.findAll.mockImplementation(async (clazz) => (clazz === card.class.MasterTag ? masterTags : []))
  context.client.findOne.mockImplementation(async (clazz, query) => {
    if (clazz === card.class.Card && query._id === doc?._id) return doc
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
    findClass: jest.fn((id: string) => ({ _id: id })),
    getAllAttributes: jest.fn((id) => (id === core.class.AttachedDoc ? new Map() : attributes)),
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
