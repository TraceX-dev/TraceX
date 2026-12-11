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
  type AnyAttribute,
  type Class,
  type CustomSequence,
  type Data,
  type Doc,
  type DocumentQuery,
  type DocumentUpdate,
  DOMAIN_SEQUENCE,
  type FindResult,
  type MeasureContext,
  type Mixin,
  type PersonId,
  type Ref,
  type SessionData,
  type TxCUD,
  type TxCreateDoc,
  type TxMixin,
  type TxUpdateDoc,
  type Type,
  type TypeIdentifier,
  type VersionableClass,
  type VersionableDoc,
  compileFieldFormula,
  compileFieldFormulas,
  Hierarchy,
  MeasureMetricsContext,
  getObjectValue,
  toFindResult,
  TxFactory,
  TxProcessor
} from '@hcengineering/core'
import { markFieldRecalculation, type Middleware, type PipelineContext } from '@hcengineering/server-core'
import { createGeneratedFieldMiddlewares } from '../generated-fields'
import { IdentifierMiddleware } from '../identifier'
import { VersioningMiddleware } from '../versioning'

interface TestCard extends VersionableDoc {
  region?: string | null
  department?: string | null
  quantity?: number
  price?: number
  total?: number | null
  reference?: string | null
  tier?: string | null
}

interface TestTag extends TestCard {
  tagTotal?: number
}

const CARD = 'test:class:Card' as Ref<Class<TestCard>>
const TAG = 'test:class:Tag' as Ref<Mixin<TestTag>>
const PERSON = 'test:account:person' as PersonId
const SPACE = core.space.Workspace

function attribute (name: keyof TestTag, type: Type<unknown>, extra: Partial<AnyAttribute> = {}): AnyAttribute {
  return {
    _id: `test:attribute:${name}` as Ref<AnyAttribute>,
    _class: core.class.Attribute,
    space: core.space.Model,
    modifiedBy: PERSON,
    modifiedOn: 0,
    attributeOf: CARD,
    name,
    label: core.string.Name,
    type,
    ...extra
  }
}

async function setup (
  template: string | null = 'REQ-{region}-{counter:3}-{department}',
  groupBy = ['region']
): Promise<{
  create: (data: Data<TestCard>) => Promise<Ref<TestCard>>
  update: (id: Ref<TestCard>, ops: DocumentUpdate<TestCard>) => Promise<void>
  addTag: (id: Ref<TestCard>) => Promise<void>
  batch: (id: Ref<TestCard>, ops: DocumentUpdate<TestCard>[]) => Promise<void>
  prepareRecalculation: (id: Ref<TestCard>) => () => Promise<void>
  get: (id: Ref<TestCard>) => TestCard
}> {
  const hierarchy = new Hierarchy()
  const sequenceId = 'test:sequence:Identifier' as Ref<CustomSequence>
  const identifierType: TypeIdentifier = {
    _class: core.class.TypeIdentifier,
    label: core.string.Id,
    of: template === null ? sequenceId : undefined
  }
  const model = [
    attribute('region', { _class: core.class.TypeString, label: core.string.String }),
    attribute('department', { _class: core.class.TypeString, label: core.string.String }),
    attribute('quantity', { _class: core.class.TypeNumber, label: core.string.Number }),
    attribute('price', { _class: core.class.TypeNumber, label: core.string.Number }),
    attribute(
      'tier',
      { _class: core.class.TypeString, label: core.string.String },
      {
        formula: 'if(total >= 10, "High", "Low")'
      }
    ),
    attribute(
      'total',
      { _class: core.class.TypeNumber, label: core.string.Number },
      {
        formula: 'quantity * price'
      }
    ),
    attribute('reference', identifierType, template === null ? {} : { identifierFormat: { template, groupBy } })
  ]
  const tag = attribute(
    'tagTotal',
    { _class: core.class.TypeNumber, label: core.string.Number },
    {
      attributeOf: TAG,
      formula: 'total * 2'
    }
  )
  jest.spyOn(hierarchy, 'hasClass').mockImplementation((clazz) => clazz === CARD || clazz === TAG)
  jest.spyOn(hierarchy, 'isMixin').mockImplementation((clazz) => clazz === TAG)
  jest.spyOn(hierarchy, 'getAllAttributes').mockImplementation((clazz) => {
    const attrs = clazz === TAG ? [...model, tag] : clazz === CARD ? model : []
    return new Map(attrs.map((attr) => [attr.name, attr]))
  })
  jest.spyOn(hierarchy, 'findAllMixins').mockImplementation((doc) => (TAG in doc ? [TAG] : []))
  jest.spyOn(hierarchy, 'getAllPossibleMixins').mockReturnValue([TAG])
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue(DOMAIN_SEQUENCE)
  const versionable: Partial<VersionableClass> = { enabled: true }
  jest
    .spyOn(hierarchy, 'classHierarchyMixin')
    .mockImplementation((clazz) => (clazz === CARD ? (versionable as VersionableClass) : undefined))
  const context: Partial<PipelineContext> = { hierarchy }
  const docs = new Map<Ref<Doc>, Doc>()
  const get = (id: Ref<TestCard>): TestCard => docs.get(id) as TestCard
  const { generate, afterWrite } = createGeneratedFieldMiddlewares()
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const release = await afterWrite(ctx, context as PipelineContext, undefined)
  if (release === undefined) throw new Error('Missing generated field release middleware')
  const storage: Partial<Middleware> = {
    findAll: async <T extends Doc>(
      _ctx: MeasureContext<SessionData>,
      clazz: Ref<Class<T>>,
      query: DocumentQuery<T>
    ): Promise<FindResult<T>> =>
      toFindResult(
        [...docs.values()].filter(
          (doc) => doc._class === clazz && Object.entries(query).every(([key, val]) => Reflect.get(doc, key) === val)
        ) as T[]
      ),
    tx: async (_ctx, txes) => {
      let result = {}
      for (const tx of txes as TxCUD<Doc>[]) {
        if (tx._class === core.class.TxCreateDoc) {
          if (docs.has(tx.objectId)) throw new Error('Duplicate document')
          docs.set(tx.objectId, TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
        } else if (tx._class === core.class.TxUpdateDoc) {
          const update = tx as TxUpdateDoc<Doc>
          const current = docs.get(tx.objectId)
          if (current === undefined) throw new Error('Missing document')
          const doc = TxProcessor.updateDoc2Doc(current, update)
          if (update.retrieve === true) result = { object: { ...doc } }
        } else if (tx._class === core.class.TxMixin) {
          const current = docs.get(tx.objectId)
          if (current === undefined) throw new Error('Missing document')
          TxProcessor.updateMixin4Doc(current, tx as TxMixin<Doc, Doc>)
        }
      }
      await release.tx(ctx, txes)
      return result
    }
  }
  const factory = new TxFactory(PERSON)
  const sequence: Data<CustomSequence> = {
    attachedTo: core.class.CustomSequence,
    prefix: 'REQ',
    sequence: 0
  }
  const seed = factory.createTxCreateDoc(core.class.CustomSequence, SPACE, sequence, sequenceId)
  docs.set(sequenceId, TxProcessor.createDoc2Doc(seed))
  const generated = await generate(ctx, context as PipelineContext, storage as Middleware)
  const identifiers = await IdentifierMiddleware.create(ctx, context as PipelineContext, generated)
  const mw = await VersioningMiddleware.create(ctx, context as PipelineContext, identifiers)
  return {
    create: async (data) => {
      const tx = factory.createTxCreateDoc(CARD, SPACE, data)
      await mw.tx(ctx, [tx])
      return tx.objectId
    },
    update: async (id, ops) => {
      await mw.tx(ctx, [factory.createTxUpdateDoc(CARD, SPACE, id, ops)])
    },
    addTag: async (id) => {
      const tx = factory.createTxMixin(id, CARD, SPACE, TAG, {})
      await mw.tx(ctx, [tx])
      expect(tx.attributes).toEqual({})
    },
    batch: async (id, ops) => {
      await mw.tx(
        ctx,
        ops.map((change) => factory.createTxUpdateDoc(CARD, SPACE, id, change))
      )
    },
    prepareRecalculation: (id) => {
      const request = factory.createTxUpdateDoc(CARD, SPACE, id, {})
      markFieldRecalculation(request)
      return async () => {
        await mw.tx(ctx, [request])
      }
    },
    get
  }
}

describe('generated fields', () => {
  it.each([
    { label: 'compound', template: 'REQ-{region}-{counter:3}-{department}', expected: 'REQ-ALM-002-IT' },
    { label: 'fixed prefix', template: null, expected: 'REQ-2' }
  ])('inherits the $label identifier across versions without taking another number', async ({ template, expected }) => {
    const { create, get } = await setup(template)
    const original = await create({ region: 'ALM', department: 'IT' })
    const version = await create({ baseId: original, region: 'ALM', department: 'IT' })
    const third = await create({ baseId: original, region: 'ALM', department: 'FIN', reference: 'external' })
    const independent = await create({ region: 'ALM', department: 'IT' })
    expect(get(version)).toMatchObject({
      _id: version,
      baseId: original,
      version: 2,
      reference: get(original).reference
    })
    expect(get(third)).toMatchObject({ _id: third, baseId: original, version: 3, reference: get(original).reference })
    expect(get(independent).reference).toBe(expected)
  })

  it('rejects incompatible formula result types and circular dependencies', () => {
    expect(() => compileFieldFormula('1 + 2', () => undefined, 'string')).toThrow('must return string')
    const numeric: Type<number> = { _class: core.class.TypeNumber, label: core.string.Number }
    const cyclic = new Map([
      ['total', attribute('total', numeric, { formula: 'quantity * 2' })],
      ['quantity', attribute('quantity', numeric, { formula: 'total / 2' })]
    ])
    expect(() => compileFieldFormulas(cyclic)).toThrow('Circular formula dependency')
  })

  it('recalculates formulas in order and clears results when an input is removed', async () => {
    const { create, update, prepareRecalculation, get } = await setup()
    const id = await create({ quantity: 2, price: 3 })
    expect(get(id).total).toBeUndefined()
    await prepareRecalculation(id)()
    expect(get(id)).toMatchObject({ total: 6, tier: 'Low' })
    const olderRequest = prepareRecalculation(id)
    await Promise.all([update(id, { $inc: { quantity: 2 } }), update(id, { price: 5 })])
    expect(get(id)).toMatchObject({ total: 6, tier: 'Low' })
    await olderRequest()
    expect(get(id)).toMatchObject({ total: 20, tier: 'High' })
    await update(id, { $unset: { price: true } })
    await prepareRecalculation(id)()
    expect(get(id)).toMatchObject({ total: null, tier: null })
  })

  it('assigns numbers once per selected group when all template fields are ready', async () => {
    const { create, update, get } = await setup()
    const pending = await create({ region: 'ALM' })
    expect(get(pending).reference).toBeUndefined()
    const [first, other] = await Promise.all([
      create({ region: 'ALM', department: 'IT' }),
      create({ region: 'AST', department: 'IT' })
    ])
    await update(pending, { department: 'FIN' })
    expect(get(first).reference).toBe('REQ-ALM-001-IT')
    expect(get(other).reference).toBe('REQ-AST-001-IT')
    expect(get(pending).reference).toBe('REQ-ALM-002-FIN')
    await update(pending, { region: 'AST', reference: 'external' })
    expect(get(pending).reference).toBe('REQ-ALM-002-FIN')
  })

  it('resolves simultaneous initialization and collisions across series', async () => {
    const { create, get } = await setup('REQ-{counter}')
    const ids = await Promise.all(['ALM', 'ALM', 'AST'].map(async (region) => await create({ region })))
    expect(new Set(ids.map((id) => get(id).reference))).toEqual(new Set(['REQ-1', 'REQ-2', 'REQ-3']))
  })

  it('uses the final inputs of a batch when assigning a number', async () => {
    const { create, batch, get } = await setup()
    const card = await create({ region: 'ALM' })
    await batch(card, [{ department: 'IT' }, { region: 'AST' }])
    const next = await create({ region: 'ALM', department: 'IT' })
    expect(get(card).reference).toBe('REQ-AST-001-IT')
    expect(get(next).reference).toBe('REQ-ALM-001-IT')
  })

  it('updates a tag formula when a source on the base card changes', async () => {
    const { create, addTag, get, update, prepareRecalculation } = await setup()
    const card = await create({ quantity: 2, price: 3 })
    await addTag(card)
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBeUndefined()
    await prepareRecalculation(card)()
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBe(12)
    await update(card, { price: 4 })
    await prepareRecalculation(card)()
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBe(16)
  })

  it('uses fresh calculated inputs when issuing an identifier and leaves unrelated formulas for the trigger', async () => {
    const { create, addTag, get, update, prepareRecalculation } = await setup('REQ-{tier}-{counter:3}-{department}', [
      'tier'
    ])
    const card = await create({ quantity: 1, price: 2 })
    await addTag(card)
    await prepareRecalculation(card)()
    expect(get(card)).toMatchObject({ total: 2, tier: 'Low' })
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBe(4)
    await update(card, { quantity: 10, department: 'IT' })
    expect(get(card)).toMatchObject({ reference: 'REQ-High-001-IT', total: 20, tier: 'High' })
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBe(4)
    await prepareRecalculation(card)()
    expect(getObjectValue(`${TAG}.tagTotal`, get(card))).toBe(40)
  })

  it('preserves stored formula results on a direct write until the trigger can recalculate them', async () => {
    const { create, get, update, prepareRecalculation } = await setup()
    const card = await create({ quantity: 2, price: 3 })
    await prepareRecalculation(card)()
    await update(card, { quantity: 5, total: 99 })
    expect(get(card).total).toBe(6)
    await prepareRecalculation(card)()
    expect(get(card).total).toBe(15)
  })
})
