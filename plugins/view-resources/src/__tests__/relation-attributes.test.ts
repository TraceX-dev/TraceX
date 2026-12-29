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
  type Association,
  type Class,
  type Doc,
  type Hierarchy,
  type Ref,
  type Relation,
  SortingOrder,
  type WithLookup
} from '@hcengineering/core'
import { isObjectAttributeReadonly } from '../readonly'
import { parseRelationAttributeKey, resolveRelationTargets } from '../relation-attributes'
import { isRelationColumnForAssociation, reorderRelationColumns } from '../relation-column-order'
import { sortAssociationRows } from '../table-sorting'

interface WeightedRelation extends Relation {
  weight: number
  note?: string
}

const assocA = 'assocA' as Ref<Association>
const assocB = 'assocB' as Ref<Association>
const cardClass = 'card:class:Test' as Ref<Class<Doc>>
const spaceId = core.space.Workspace
const userId = core.account.System

function makeRelation (id: string, association: Ref<Association>, weight: number, note?: string): WeightedRelation {
  return {
    _id: id as Ref<WeightedRelation>,
    _class: association,
    space: spaceId,
    modifiedOn: 0,
    modifiedBy: userId,
    docA: 'docA' as Ref<Doc>,
    docB: 'docB' as Ref<Doc>,
    association,
    weight,
    note
  }
}

function makeDoc (id: string, extra: Partial<WithLookup<Doc>> = {}): WithLookup<Doc> {
  return {
    _id: id as Ref<Doc>,
    _class: cardClass,
    space: spaceId,
    modifiedOn: 0,
    modifiedBy: userId,
    ...extra
  }
}

describe('parseRelationAttributeKey', () => {
  it('parses direct relation attribute keys', () => {
    expect(parseRelationAttributeKey(`$relation.${assocA}.weight`)).toEqual({
      associationId: assocA,
      attrName: 'weight',
      isDirect: true
    })
  })

  it('ignores direction-only $relation keys', () => {
    expect(parseRelationAttributeKey(`$relation.${assocA}.A`)).toBeUndefined()
    expect(parseRelationAttributeKey(`$relation.${assocA}.B`)).toBeUndefined()
  })

  it('parses single and nested association relation attribute keys', () => {
    expect(parseRelationAttributeKey(`$associations.${assocA}_b.$relation.weight`)).toEqual({
      associationId: assocA,
      attrName: 'weight',
      isDirect: false
    })
    expect(parseRelationAttributeKey(`$associations.${assocA}_b.$associations.${assocB}_a.$relation.note`)).toEqual({
      associationId: assocB,
      attrName: 'note',
      isDirect: false
    })
  })

  it('returns undefined for target doc fields and regular fields', () => {
    expect(parseRelationAttributeKey(`$associations.${assocA}_b`)).toBeUndefined()
    expect(parseRelationAttributeKey(`$associations.${assocA}_b.title`)).toBeUndefined()
    expect(parseRelationAttributeKey('title')).toBeUndefined()
  })
})

describe('resolveRelationTargets', () => {
  it('resolves direct $relation targets', () => {
    const rel = makeRelation('rel-1', assocA, 42, 'hello')
    const linkedDoc = makeDoc('target-1', { $relation: rel })
    expect(resolveRelationTargets(linkedDoc, `$relation.${assocA}.weight`)).toEqual([rel])
  })

  it('resolves association-path $relation targets for multiple and nested links', () => {
    const rel1 = makeRelation('rel-1', assocA, 10)
    const rel2 = makeRelation('rel-2', assocA, 20)
    const nestedRel = makeRelation('rel-3', assocB, 99, 'deep')

    const nestedTarget = makeDoc('nested-1', { $relation: nestedRel })
    const child1 = makeDoc('child-1', {
      $relation: rel1,
      $associations: { [`${assocB}_a`]: [nestedTarget] }
    })
    const child2 = makeDoc('child-2', { $relation: rel2 })
    const root = makeDoc('root-1', {
      $associations: { [`${assocA}_b`]: [child1, child2] }
    })

    expect(resolveRelationTargets(root, `$associations.${assocA}_b.$relation.weight`)).toEqual([rel1, rel2])
    expect(resolveRelationTargets(root, `$associations.${assocA}_b.$associations.${assocB}_a.$relation.note`)).toEqual([
      nestedRel
    ])
  })
})

describe('sortAssociationRows', () => {
  it('sorts nested relation groups by their first value in the requested direction', () => {
    const child = (id: string, notes: string[]): WithLookup<Doc> =>
      makeDoc(id, {
        $associations: {
          [`${assocB}_a`]: notes.map((note) =>
            makeDoc(`${id}-${note}`, { $relation: makeRelation(`${id}-rel-${note}`, assocB, 0, note) })
          )
        }
      })

    const first = makeDoc('first', { $associations: { [`${assocA}_b`]: [child('child-1', ['Zebra', 'Apple'])] } })
    const second = makeDoc('second', { $associations: { [`${assocA}_b`]: [child('child-2', ['Pear'])] } })
    const missing = makeDoc('missing')
    const objects = [missing, second, first]
    const key = `$associations.${assocA}_b.$associations.${assocB}_a.$relation.note`

    expect(sortAssociationRows(objects, [key], SortingOrder.Ascending)).toEqual([first, second, missing])
    expect(sortAssociationRows(objects, [key], SortingOrder.Descending)).toEqual([first, second, missing])
    expect(objects).toEqual([missing, second, first])
  })

  it('sorts relation fields numerically and uses the next key to break ties', () => {
    const first = makeDoc('first', { $relation: makeRelation('rel-1', assocA, 2, 'Zebra') })
    const second = makeDoc('second', { $relation: makeRelation('rel-2', assocA, 10, 'Apple') })
    const third = makeDoc('third', { $relation: makeRelation('rel-3', assocA, 2, 'Pear') })
    const keys = ['$relation.weight', '$relation.note']

    expect(sortAssociationRows([first, second, third], keys, SortingOrder.Ascending)).toEqual([third, first, second])
    expect(sortAssociationRows([first, second, third], keys, SortingOrder.Descending)).toEqual([second, first, third])
  })
})

describe('relation columns filtering and readonly checks', () => {
  it('filters direct $relation columns to the active association', () => {
    const colA = `$relation.${assocA}.weight`
    const colB = `$relation.${assocB}.note`
    expect(isRelationColumnForAssociation(colA, assocA)).toBe(true)
    expect(isRelationColumnForAssociation(colB, assocA)).toBe(false)
    expect(isRelationColumnForAssociation(colA)).toBe(false)

    const reordered = reorderRelationColumns(['title', colB, colA], 0, 1, assocA)
    expect(reordered).toEqual([colA, colB, 'title'])
  })

  it('does not treat relation attributes as readonly based on target card locks', () => {
    const lockedCard = {
      ...makeDoc('locked-1'),
      readonly: true,
      readonlyFields: ['weight']
    }
    const hierarchy: Pick<Hierarchy, 'isMixin' | 'getAncestors'> = {
      isMixin: () => false,
      getAncestors: () => [cardClass]
    }
    expect(isObjectAttributeReadonly(lockedCard, { key: `$relation.${assocA}.weight` }, hierarchy)).toBe(false)
    expect(
      isObjectAttributeReadonly(lockedCard, { key: `$associations.${assocA}_b.$relation.weight` }, hierarchy)
    ).toBe(false)
  })
})
