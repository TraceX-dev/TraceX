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

import core from '@hcengineering/core'
import type { Association, Class, Doc, Hierarchy, ModelDb, Ref } from '@hcengineering/core'
import process, { createContext } from '@hcengineering/process'
import type { ContextId, Execution, Process, ProcessFunction } from '@hcengineering/process'
import type { ProcessControl } from '@hcengineering/server-process'
import { ArrayLength, RelationAggregate, RelationCount } from '../transform'
import { getContextValue } from '../utils'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: jest.fn(async () => ArrayLength)
}))

const contextId = 'items' as ContextId
const execution = {
  card: 'card',
  process: 'process',
  context: { [contextId]: ['first', 'second', 'first', null] }
} as unknown as Execution
const definition = {
  _id: execution.process,
  masterTag: core.class.Doc,
  bindings: { relationSlot: 'association', arraySlot: 'items' },
  context: { [contextId]: { _class: core.class.ArrOf } }
} as unknown as Process

function makeControl (): { control: ProcessControl, findAll: jest.Mock } {
  const findAll = jest.fn().mockResolvedValue([])
  const control = {
    cache: new Map([[execution.card, { _class: core.class.Doc }]]),
    client: {
      findAll,
      getModel: () => ({
        findObject: (id: Ref<Doc>) => {
          if (id === execution.process) return definition
          return { _id: id }
        }
      }),
      getHierarchy: () => ({
        isMixin: () => false,
        findAttribute: () => ({ type: { _class: core.class.ArrOf } }),
        hasMixin: () => true,
        as: () => ({ func: 'array-length' })
      })
    }
  } as unknown as ProcessControl
  return { control, findAll }
}

describe('array length in process context', () => {
  it('counts every saved element without reducing the list or removing duplicates', async () => {
    const source = createContext({
      type: 'context',
      id: contextId,
      key: '',
      functions: [{ func: process.function.ArrayLength, props: {} }]
    })
    await expect(getContextValue(source, makeControl().control, execution)).resolves.toBe(4)
    expect(execution.context[contextId]).toEqual(['first', 'second', 'first', null])
  })

  it('returns zero for an unset array attribute, including imported bindings', async () => {
    const source = createContext({
      type: 'attribute',
      key: 'arraySlot',
      functions: [{ func: process.function.ArrayLength, props: {} }]
    })
    await expect(getContextValue(source, makeControl().control, execution)).resolves.toBe(0)
  })

  it('lets another function handle an unset attribute without checking its identifier', async () => {
    const source = createContext({
      type: 'attribute',
      key: 'arraySlot',
      functions: [{ func: 'process:function:CustomArrayFunction' as Ref<ProcessFunction>, props: {} }]
    })
    await expect(getContextValue(source, makeControl().control, execution)).resolves.toBe(0)
  })

  it('preserves the missing attribute error when no function is selected', async () => {
    const source = createContext({ type: 'attribute', key: 'arraySlot' })
    await expect(getContextValue(source, makeControl().control, execution)).rejects.toThrow()
  })

  it.each([[], null, undefined])('returns zero for an empty input: %p', (value) => {
    expect(ArrayLength(value)).toBe(0)
  })
})

describe('relation count in process context', () => {
  it.each(['A', 'B'] as const)('counts links on side %s and resolves imported bindings', async (direction) => {
    const { control, findAll } = makeControl()
    findAll.mockResolvedValue([{ _id: 'first' }, { _id: 'second' }])
    await expect(RelationCount(null, { association: 'relationSlot', direction }, control, execution)).resolves.toBe(2)
    expect(findAll).toHaveBeenCalledTimes(1)
    expect(findAll).toHaveBeenCalledWith(core.class.Relation, {
      association: 'association',
      ...(direction === 'A' ? { docB: execution.card } : { docA: execution.card })
    })
  })

  it.each(['A', 'B'] as const)('returns zero for an empty relation on side %s', async (direction) => {
    await expect(
      RelationCount(null, { association: 'association', direction }, makeControl().control, execution)
    ).resolves.toBe(0)
  })

  it.each([{}, { association: 'association', direction: 'invalid' }])('rejects invalid parameters', async (props) => {
    const { control, findAll } = makeControl()
    await expect(RelationCount(null, props, control, execution)).rejects.toThrow()
    expect(findAll).not.toHaveBeenCalled()
  })
})

describe('relation aggregate in process context', () => {
  const targetClass = 'card:class:Item' as Ref<Class<Doc>>
  const assocId = 'association' as Ref<Association>
  const aggregateProcess: Partial<Process> = {
    _id: execution.process,
    masterTag: core.class.Doc,
    bindings: {
      relationSlot: assocId,
      priceSlot: 'price',
      qtySlot: 'quantity'
    }
  }
  const assocDoc: Partial<Association> = {
    _id: assocId,
    classA: core.class.Doc,
    classB: targetClass,
    type: '1:N'
  }

  function makeAggregateControl (): { control: ProcessControl, findAll: jest.Mock } {
    const findAll = jest.fn().mockResolvedValue([])
    const model: Partial<ModelDb> = {
      findObject: jest.fn().mockImplementation((id: Ref<Doc>) => {
        if (id === execution.process) return aggregateProcess
        if (id === assocId) return assocDoc
        return undefined
      })
    }
    const hierarchy: Partial<Hierarchy> = {
      hasClass: () => true,
      isMixin: () => false,
      findAttribute: () => undefined
    }
    const client: Partial<ProcessControl['client']> = {
      findAll,
      getModel: () => model as ModelDb,
      getHierarchy: () => hierarchy as Hierarchy
    }
    const control: Partial<ProcessControl> = {
      cache: new Map([[execution.card, { _class: core.class.Doc }]]),
      client: client as ProcessControl['client']
    }
    return { control: control as ProcessControl, findAll }
  }

  it('computes sum(child.price * relation.quantity) with exact per-link matching and duplicate children', async () => {
    const { control, findAll } = makeAggregateControl()
    findAll
      .mockResolvedValueOnce([
        { _id: 'r1', docA: execution.card, docB: 'item-1', quantity: 2 },
        { _id: 'r2', docA: execution.card, docB: 'item-2', quantity: 3 },
        { _id: 'r3', docA: execution.card, docB: 'item-1', quantity: 4 },
        { _id: 'r4', docA: execution.card, docB: 'item-3' }
      ])
      .mockResolvedValueOnce([
        // Returned in reverse order to ensure matching is done by _id, not by array index
        { _id: 'item-3', price: 999 },
        { _id: 'item-2', price: 20 },
        { _id: 'item-1', price: 10 }
      ])

    const result = await RelationAggregate(
      null,
      {
        association: 'relationSlot',
        direction: 'B',
        aggregate: 'sum',
        leftSource: 'target',
        leftKey: 'priceSlot',
        operator: 'multiply',
        rightSource: 'relation',
        rightKey: 'qtySlot'
      },
      control,
      execution
    )
    // (10 * 2) + (20 * 3) + (10 * 4) = 20 + 60 + 40 = 120 (r4 skipped because quantity is missing)
    expect(result).toBe(120)
    expect(findAll).toHaveBeenNthCalledWith(1, core.class.Relation, {
      association: assocId,
      docA: execution.card
    })
    expect(findAll).toHaveBeenNthCalledWith(2, targetClass, {
      _id: { $in: ['item-1', 'item-2', 'item-3'] }
    })
  })

  it('supports all aggregates and operators and skips division by zero', async () => {
    const { control, findAll } = makeAggregateControl()
    const relations = [
      { _id: 'r1', docA: execution.card, docB: 'item-1', quantity: 2 },
      { _id: 'r2', docA: execution.card, docB: 'item-2', quantity: 0 },
      { _id: 'r3', docA: execution.card, docB: 'item-3', quantity: 5 }
    ]
    const items = [
      { _id: 'item-1', price: 10 },
      { _id: 'item-2', price: 30 },
      { _id: 'item-3', price: 20 }
    ]
    findAll.mockResolvedValueOnce(relations).mockResolvedValueOnce(items)
    await expect(
      RelationAggregate(
        null,
        {
          association: assocId,
          direction: 'B',
          aggregate: 'avg',
          leftSource: 'target',
          leftKey: 'price',
          operator: 'divide',
          rightSource: 'relation',
          rightKey: 'quantity'
        },
        control,
        execution
      )
    ).resolves.toBe(4.5) // (10/2=5, skip 30/0, 20/5=4) -> avg(5, 4) = 4.5

    findAll.mockResolvedValueOnce(relations).mockResolvedValueOnce(items)
    await expect(
      RelationAggregate(
        null,
        {
          association: assocId,
          direction: 'B',
          aggregate: 'max',
          leftSource: 'target',
          leftKey: 'price',
          operator: 'subtract',
          rightSource: 'relation',
          rightKey: 'quantity'
        },
        control,
        execution
      )
    ).resolves.toBe(30) // max(8, 30, 15) = 30
  })

  it('skips querying target cards when both operands come from relation attributes', async () => {
    const { control, findAll } = makeAggregateControl()
    findAll.mockResolvedValueOnce([
      { _id: 'r1', docA: execution.card, docB: 'item-1', rate: 5, quantity: 3 },
      { _id: 'r2', docA: execution.card, docB: 'item-2', rate: 10, quantity: 2 }
    ])
    await expect(
      RelationAggregate(
        null,
        {
          association: assocId,
          direction: 'B',
          aggregate: 'sum',
          leftSource: 'relation',
          leftKey: 'rate',
          operator: 'multiply',
          rightSource: 'relation',
          rightKey: 'quantity'
        },
        control,
        execution
      )
    ).resolves.toBe(35)
    expect(findAll).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['sum', 0],
    ['product', 1],
    ['avg', null],
    ['min', null],
    ['max', null]
  ] as const)('returns %p for empty relation list with aggregate %s', async (aggregate, expected) => {
    const { control } = makeAggregateControl()
    await expect(
      RelationAggregate(
        null,
        {
          association: assocId,
          direction: 'B',
          aggregate,
          leftSource: 'target',
          leftKey: 'price',
          operator: 'multiply',
          rightSource: 'relation',
          rightKey: 'quantity'
        },
        control,
        execution
      )
    ).resolves.toBe(expected)
  })

  it.each([
    {},
    {
      association: assocId,
      direction: 'B',
      aggregate: 'invalid',
      leftSource: 'target',
      leftKey: 'price',
      operator: 'multiply',
      rightSource: 'relation',
      rightKey: 'quantity'
    },
    {
      association: assocId,
      direction: 'B',
      aggregate: 'sum',
      leftSource: 'target',
      leftKey: 'price',
      operator: 'pow',
      rightSource: 'relation',
      rightKey: 'quantity'
    }
  ])('rejects invalid RelationAggregate parameters', async (props) => {
    const { control, findAll } = makeAggregateControl()
    await expect(RelationAggregate(null, props, control, execution)).rejects.toThrow()
    expect(findAll).not.toHaveBeenCalled()
  })
})
