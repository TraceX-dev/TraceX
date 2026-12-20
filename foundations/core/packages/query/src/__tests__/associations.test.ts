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
  ClassifierKind,
  createClient,
  DOMAIN_MODEL,
  DOMAIN_RELATION,
  TxFactory,
  TxOperations,
  type Association,
  type Client,
  type Ref,
  type Relation
} from '@hcengineering/core'
import { LiveQuery } from '..'
import { connect } from './connection'
import { test as testModel, type AttachedComment } from './minmodel'

let storage: Client
let query: LiveQuery
let factory: TxOperations
let associationId: Ref<Association>
let firstComment: Ref<AttachedComment>
let secondComment: Ref<AttachedComment>

beforeEach(async () => {
  storage = await createClient(connect)
  query = new LiveQuery(storage)
  storage.notify = (...txes) => {
    void query.tx(...txes)
  }
  factory = new TxOperations(storage, core.account.System)

  await factory.createDoc(
    core.class.Class,
    core.space.Model,
    {
      label: core.string.Relation,
      extends: core.class.Doc,
      kind: ClassifierKind.CLASS,
      domain: DOMAIN_RELATION
    },
    core.class.Relation
  )
  await factory.createDoc(
    core.class.Class,
    core.space.Model,
    {
      label: core.string.Relation,
      extends: core.class.Class,
      kind: ClassifierKind.CLASS,
      domain: DOMAIN_MODEL
    },
    core.class.Association
  )
  associationId = await factory.createDoc(core.class.Association, core.space.Model, {
    label: core.string.Relation,
    extends: core.class.Relation,
    kind: ClassifierKind.CLASS,
    classA: testModel.class.TestComment,
    classB: testModel.class.TestComment,
    nameA: 'parent',
    nameB: 'children',
    type: '1:N'
  })

  firstComment = await factory.addCollection(
    testModel.class.TestComment,
    core.space.Workspace,
    core.space.Workspace,
    core.class.Space,
    'comments',
    { message: 'First' }
  )
  secondComment = await factory.addCollection(
    testModel.class.TestComment,
    core.space.Workspace,
    core.space.Workspace,
    core.class.Space,
    'comments',
    { message: 'Second' }
  )
})

afterEach(async () => {
  await query.close()
})

test('updates $associations on add, update, remove, and refreshTransactions for Relation subclasses', async () => {
  interface WeightedRelation extends Relation {
    weight?: number
  }

  const results: Array<Array<{ _id: Ref<AttachedComment>, weight?: number }>> = []
  let resolveNext: (() => void) | undefined
  const waitForUpdate = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      resolveNext = resolve
    })
  }

  const initialReady = waitForUpdate()
  query.query(
    testModel.class.TestComment,
    { _id: firstComment },
    (docs) => {
      const linked = (docs[0]?.$associations?.[`${associationId}_b`] ?? []) as Array<
        AttachedComment & { $relation?: WeightedRelation }
      >
      results.push(linked.map((d) => ({ _id: d._id, weight: d.$relation?.weight })))
      resolveNext?.()
      resolveNext = undefined
    },
    { associations: [[associationId, 1]] }
  )
  await initialReady
  expect(results.at(-1)).toEqual([])

  // Add relation using the Association subclass _class with custom attribute
  const afterAdd = waitForUpdate()
  const relationId = await factory.createDoc<WeightedRelation>(associationId, core.space.Workspace, {
    association: associationId,
    docA: firstComment,
    docB: secondComment,
    weight: 10
  })
  await afterAdd
  expect(results.at(-1)).toEqual([{ _id: secondComment, weight: 10 }])

  // Update custom attribute on the relation and expect live in-place $relation update
  const afterUpdate = waitForUpdate()
  await factory.updateDoc<WeightedRelation>(associationId, core.space.Workspace, relationId, { weight: 42 })
  await afterUpdate
  expect(results.at(-1)).toEqual([{ _id: secondComment, weight: 42 }])

  // refreshTransactions should recognize subclass Relation transactions as affecting association queries
  const afterRefresh = waitForUpdate()
  const txFactory = new TxFactory(core.account.System)
  const syntheticTx = txFactory.createTxUpdateDoc<Relation>(associationId, core.space.Workspace, relationId, {})
  await query.refreshTransactions(syntheticTx)
  await afterRefresh
  expect(results.at(-1)).toEqual([{ _id: secondComment, weight: 42 }])

  // Remove relation using the Association subclass _class
  const afterRemove = waitForUpdate()
  await factory.removeDoc(associationId, core.space.Workspace, relationId)
  await afterRemove
  expect(results.at(-1)).toEqual([])
})
