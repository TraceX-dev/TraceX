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
  type Doc,
  type DocumentUpdate,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  type PersonId,
  type Ref,
  type SessionData,
  toFindResult,
  type Tx,
  TxFactory,
  type TypeIdentifier
} from '@hcengineering/core'
import type { Middleware, PipelineContext } from '@hcengineering/server-core'
import { IdentifierMiddleware } from '../identifier'

interface TestDoc extends Doc {
  identity: string
}

const SOURCE_CLASS = 'test:class:Source' as Ref<Class<TestDoc>>
const TARGET_CLASS = 'test:class:Target' as Ref<Class<TestDoc>>
const SOURCE_SEQUENCE = 'test:sequence:Source' as Ref<CustomSequence>
const TARGET_SEQUENCE = 'test:sequence:Target' as Ref<CustomSequence>
const ACCOUNT = 'test:account' as PersonId

function identifierAttribute (owner: Ref<Class<TestDoc>>, sequence: Ref<CustomSequence>): AnyAttribute {
  const type: TypeIdentifier = { _class: core.class.TypeIdentifier, label: core.string.Id, of: sequence }
  return {
    _id: `${owner}:identity` as Ref<AnyAttribute>,
    _class: core.class.Attribute,
    space: core.space.Model,
    modifiedBy: ACCOUNT,
    modifiedOn: 0,
    attributeOf: owner,
    name: 'identity',
    label: core.string.Id,
    type
  }
}

describe('identifier allocation on class change', () => {
  it.each([
    { name: 'a different sequence for the same field', from: SOURCE_SEQUENCE, expected: 'TARGET-8' },
    { name: 'a shared sequence', from: TARGET_SEQUENCE, expected: undefined },
    { name: 'a new identifier field', from: undefined, expected: 'TARGET-8' }
  ])('handles $name', async ({ from, expected }) => {
    const hierarchy = new Hierarchy()
    const sourceAttributes = new Map<string, AnyAttribute>()
    if (from !== undefined) sourceAttributes.set('identity', identifierAttribute(SOURCE_CLASS, from))
    const targetAttributes = new Map([['identity', identifierAttribute(TARGET_CLASS, TARGET_SEQUENCE)]])
    jest
      .spyOn(hierarchy, 'getAllAttributes')
      .mockImplementation((clazz) => (clazz === SOURCE_CLASS ? sourceAttributes : targetAttributes))
    const sequence: CustomSequence = {
      _id: TARGET_SEQUENCE,
      _class: core.class.CustomSequence,
      space: core.space.Workspace,
      modifiedBy: ACCOUNT,
      modifiedOn: 0,
      attachedTo: core.class.CustomSequence,
      prefix: 'TARGET',
      sequence: 7
    }
    const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
    const context: Partial<PipelineContext> = { hierarchy }
    const findAll = jest.fn(async () => toFindResult([sequence]))
    const factory = new TxFactory(ACCOUNT)
    const operations: DocumentUpdate<TestDoc> & { _class: Ref<Class<TestDoc>> } = { _class: TARGET_CLASS }
    const update = factory.createTxUpdateDoc(SOURCE_CLASS, core.space.Workspace, 'test:doc' as Ref<TestDoc>, operations)
    const tx = jest.fn(async (_ctx: MeasureContext<SessionData>, [transaction]: Tx[]) =>
      transaction === update ? {} : { object: { ...sequence, sequence: 8 } }
    )
    const next: Partial<Middleware> = { findAll: findAll as Middleware['findAll'], tx }
    const middleware = await IdentifierMiddleware.create(ctx, context as PipelineContext, next as Middleware)

    await middleware.tx(ctx, [update])

    expect(update.operations.identity).toBe(expected)
    expect(tx).toHaveBeenLastCalledWith(ctx, [update])
    if (expected === undefined) {
      expect(findAll).not.toHaveBeenCalled()
      expect(tx).toHaveBeenCalledTimes(1)
    } else {
      expect(findAll).toHaveBeenCalledWith(ctx, core.class.CustomSequence, { _id: TARGET_SEQUENCE }, undefined)
      expect(tx).toHaveBeenCalledTimes(2)
      expect(tx).toHaveBeenNthCalledWith(1, ctx, [
        expect.objectContaining({
          objectId: TARGET_SEQUENCE,
          operations: { $inc: { sequence: 1 } }
        })
      ])
    }
  })
})
