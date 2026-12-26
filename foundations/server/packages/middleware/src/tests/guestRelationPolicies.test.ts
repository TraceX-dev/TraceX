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
  AccountRole,
  generateId,
  MeasureMetricsContext,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  TxFactory
} from '@hcengineering/core'
import type { PipelineContext } from '@hcengineering/server-core'
import { GuestPermissionsMiddleware } from '../guestPermissions'

const POLICY = 'test:permission:CardPolicy' as Ref<Doc>
const CARD = 'test:class:Card' as Ref<Class<Doc>>
const PRODUCT = 'test:class:Product' as Ref<Class<Doc>>
const OTHER_CLASS = 'test:class:Other' as Ref<Class<Doc>>
const CARD_SPACE_CLASS = 'test:class:CardSpace' as Ref<Class<Space>>
// Card -> Product
const ASSOCIATION = 'test:association:CardProduct' as Ref<Class<Doc>>
// Card -> Card
const CARD_ASSOCIATION = 'test:association:CardCard' as Ref<Class<Doc>>
const SPACE = 'test:space:Cards' as Ref<Space>
const HIDDEN_SPACE = 'test:space:Hidden' as Ref<Space>
const GUEST = 'test:guest' as PersonId
const OTHER = 'test:other' as PersonId
const GUEST_UUID = generateId() as unknown as AccountUuid

const product = generateId()
const hiddenProduct = generateId()
const ownCard = generateId()
const foreignCard = generateId()
const otherDoc = generateId()
const hiddenCard = generateId()
const lonelyHiddenProduct = generateId()

function makeDoc (
  _id: Ref<Doc>,
  _class: Ref<Class<Doc>>,
  space: Ref<Space>,
  createdBy: PersonId = OTHER,
  extra: Record<string, unknown> = {}
): Doc {
  return { _id, _class, space, modifiedOn: 0, modifiedBy: createdBy, createdBy, ...extra }
}

const docs = new Map<Ref<Doc>, Doc>([
  [SPACE, makeDoc(SPACE, CARD_SPACE_CLASS, core.space.Space, OTHER, { members: [GUEST_UUID], archived: false })],
  [HIDDEN_SPACE, makeDoc(HIDDEN_SPACE, CARD_SPACE_CLASS, core.space.Space, OTHER, { members: [], archived: false })],
  [product, makeDoc(product, PRODUCT, SPACE)],
  [hiddenProduct, makeDoc(hiddenProduct, PRODUCT, HIDDEN_SPACE)],
  [ownCard, makeDoc(ownCard, CARD, SPACE, GUEST)],
  [foreignCard, makeDoc(foreignCard, CARD, SPACE)],
  [otherDoc, makeDoc(otherDoc, OTHER_CLASS, SPACE)],
  [hiddenCard, makeDoc(hiddenCard, CARD, HIDDEN_SPACE)],
  [lonelyHiddenProduct, makeDoc(lonelyHiddenProduct, PRODUCT, HIDDEN_SPACE)]
])

// Existing relations: a readable card and a hidden card are related to hidden products.
const relations = [
  { _class: ASSOCIATION, association: ASSOCIATION, docA: foreignCard, docB: hiddenProduct },
  { _class: ASSOCIATION, association: ASSOCIATION, docA: hiddenCard, docB: lonelyHiddenProduct },
  { _class: CARD_ASSOCIATION, association: CARD_ASSOCIATION, docA: hiddenCard, docB: foreignCard }
]

const associations: Record<string, { classA: Ref<Class<Doc>>, classB: Ref<Class<Doc>> }> = {
  [ASSOCIATION]: { classA: CARD, classB: PRODUCT },
  [CARD_ASSOCIATION]: { classA: CARD, classB: CARD }
}

// A class permission listed directly in the group, like the guest permission of cards.
const group = {
  ...makeDoc(generateId(), core.class.ModulePermissionGroup, core.space.Model),
  role: AccountRole.Guest,
  permissions: [POLICY],
  enabled: true
}

const policy = {
  ...makeDoc(POLICY, core.class.ClassPermission, core.space.Model),
  targetClass: CARD
}

function makeMiddleware (groups: Doc[] = [group]): GuestPermissionsMiddleware {
  const findAll = async (_ctx: MeasureContext, _class: Ref<Class<Doc>>, query: any): Promise<Doc[]> => {
    if (_class === core.class.ModulePermissionGroup) return groups
    if (_class === core.class.Permission) return []
    if (_class === core.class.ClassPermission) {
      return query?._id?.$in?.includes(POLICY) === true ? [policy] : []
    }
    if (_class === core.class.Collaborator) return []
    if (associations[_class] !== undefined) {
      return relations.filter(
        (it) =>
          it._class === _class &&
          (query.docA === undefined || it.docA === query.docA) &&
          (query.docB === undefined || it.docB === query.docB)
      ) as any
    }
    const ids: Array<Ref<Doc>> = typeof query?._id === 'string' ? [query._id] : (query?._id?.$in ?? [])
    return ids
      .map((id) => docs.get(id))
      .filter((doc): doc is Doc => doc !== undefined && (_class === doc._class || _class === core.class.Space))
  }
  const hierarchy = {
    isDerived: (a: Ref<Class<Doc>>, b: Ref<Class<Doc>>) =>
      a === b ||
      (associations[a] !== undefined && b === core.class.Relation) ||
      (a === core.class.ClassPermission && b === core.class.Permission),
    findClass: (_class: Ref<Class<Doc>>) => associations[_class],
    getAncestors: (_class: Ref<Class<Doc>>) => [_class],
    hasClass: () => true,
    classHierarchyMixin: () => undefined
  }
  const modelDb = { findAllSync: () => [] }
  const context = { hierarchy, modelDb } as unknown as PipelineContext
  const next = { tx: async () => ({}) }
  const mw = new (GuestPermissionsMiddleware as any)(context, next) as GuestPermissionsMiddleware
  ;(mw as any).findAll = findAll
  return mw
}

function makeCtx (): MeasureContext<SessionData> {
  const account: Account = {
    uuid: GUEST_UUID,
    role: AccountRole.Guest,
    primarySocialId: GUEST,
    socialIds: [GUEST],
    fullSocialIds: []
  }
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = { account, broadcast: { txes: [], queue: [], sessions: {} } } as any
  return ctx
}

const factory = new TxFactory(GUEST)

function card (_id: Ref<Doc>, space = SPACE): Tx {
  return factory.createTxCreateDoc(CARD, space, {}, _id)
}

function relation (
  docA: Ref<Doc>,
  docB: Ref<Doc>,
  association = ASSOCIATION,
  overrides: { space?: Ref<Space>, attributes?: Record<string, unknown> } = {}
): Tx {
  return factory.createTxCreateDoc(association, overrides.space ?? core.space.Workspace, {
    docA,
    docB,
    association,
    ...overrides.attributes
  })
}

function apply (txes: Tx[], match: any[] = []): Tx {
  return factory.createTxApplyIf(SPACE, undefined, match, [], txes as any, 'test')
}

async function allowed (txes: Tx[], mw = makeMiddleware()): Promise<void> {
  await mw.tx(makeCtx(), txes)
}

async function forbidden (txes: Tx[], mw = makeMiddleware()): Promise<void> {
  await expect(mw.tx(makeCtx(), txes)).rejects.toThrow()
}

describe('GuestPermissionsMiddleware relations of a created target', () => {
  it('allows a relation between a card created in the apply and a readable document', async () => {
    const newCard = generateId()
    await allowed([apply([card(newCard), relation(newCard, product)])])
    // The created card may be either end.
    await allowed([apply([card(newCard), relation(foreignCard, newCard, CARD_ASSOCIATION)])])
  })

  it('allows a relation between two cards created in the apply', async () => {
    const a = generateId()
    const b = generateId()
    await allowed([apply([card(a), card(b), relation(a, b, CARD_ASSOCIATION)])])
  })

  it('forbids a relation to a document the guest can not read', async () => {
    const newCard = generateId()
    await forbidden([apply([card(newCard), relation(newCard, lonelyHiddenProduct)])])
    await forbidden([apply([card(newCard), relation(newCard, generateId())])])
  })

  it('allows copying a relation of a readable document to a document the guest can not read', async () => {
    const newCard = generateId()
    // `foreignCard`, which the guest can read, is related to `hiddenProduct`.
    await allowed([apply([card(newCard), relation(newCard, hiddenProduct)])])
    // The same with the created card as the other end.
    await allowed([apply([card(newCard), relation(hiddenCard, newCard, CARD_ASSOCIATION)])])
  })

  it('does not accept a copy by another association or from a document the guest can not read', async () => {
    const newCard = generateId()
    // Only `hiddenCard` is related to `lonelyHiddenProduct`.
    await forbidden([apply([card(newCard), relation(newCard, lonelyHiddenProduct)])])
    // `hiddenCard` is the source of a card relation, not its target.
    await forbidden([apply([card(newCard), relation(newCard, hiddenCard, CARD_ASSOCIATION)])])
  })

  it('does not take a create with the id of an existing document for a created target', async () => {
    await forbidden([apply([card(foreignCard), relation(foreignCard, product)])])
    await forbidden([apply([card(hiddenCard), relation(hiddenCard, product)])])
  })

  it('forbids a relation whose other end is not of the association class', async () => {
    const newCard = generateId()
    await forbidden([apply([card(newCard), relation(newCard, otherDoc)])])
  })

  it('forbids relations between existing documents, own ones included', async () => {
    await forbidden([relation(ownCard, product)])
    await forbidden([apply([relation(ownCard, product)])])
    await forbidden([apply([card(generateId()), relation(ownCard, product)])])
  })

  it('forbids a relation of a card created outside of the apply', async () => {
    const newCard = generateId()
    await forbidden([card(newCard), relation(newCard, product)])
  })

  it('does not grant access from a conditional nested apply', async () => {
    const newCard = generateId()
    const nested = apply([card(newCard)], [{ _class: CARD, query: { _id: generateId() } }])
    await forbidden([apply([nested, relation(newCard, product)])])
  })

  it('forbids malformed relations', async () => {
    const newCard = generateId()
    await forbidden([apply([card(newCard), relation(newCard, product, ASSOCIATION, { space: SPACE })])])
    await forbidden([
      apply([card(newCard), relation(newCard, product, ASSOCIATION, { attributes: { association: CARD_ASSOCIATION } })])
    ])
    await forbidden([
      apply([card(newCard), relation(newCard, product, ASSOCIATION, { attributes: { docB: undefined } })])
    ])
  })

  it('forbids relations while the guest can not create cards', async () => {
    const newCard = generateId()
    const disabled = makeMiddleware([{ ...group, enabled: false } as any])
    await forbidden([apply([card(newCard), relation(newCard, product)])], disabled)
  })
})
