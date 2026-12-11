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

import core, { type AnyAttribute, type Doc, type Hierarchy, type Ref } from '@hcengineering/core'
import type { ContextId } from '@hcengineering/process'
import { getVisibleResults } from '../result-visibility'
import type { ResolvedUserResult } from '../selection-space'

const amount = 'amount-result' as ContextId
const reason = 'reason-result' as ContextId
interface TestCard extends Doc {
  amount: number
}
const doc: TestCard = {
  _id: 'card' as Ref<TestCard>,
  _class: core.class.Doc,
  space: core.space.Model,
  modifiedOn: 0,
  modifiedBy: core.account.System,
  amount: 150000
}
const amountAttribute: Partial<AnyAttribute> = {
  _id: 'amount-attribute' as Ref<AnyAttribute>,
  name: 'amount',
  attributeOf: core.class.Doc
}
const reasonAttribute: Partial<AnyAttribute> = {
  _id: 'reason-attribute' as Ref<AnyAttribute>,
  name: 'reason',
  attributeOf: core.class.Doc,
  visibleIf: { amount: { $gte: 100000 } }
}
const hierarchy: Partial<Hierarchy> = {
  getBaseClass: (owner) => owner,
  isDerived: () => true,
  findAttribute: (_owner, field) => (field === 'amount' ? (amountAttribute as AnyAttribute) : undefined),
  isMixin: () => false
}
const amountInput: ResolvedUserResult = {
  _id: amount,
  name: 'Amount',
  key: 'amount',
  type: { _class: core.class.TypeNumber, label: core.string.Number },
  attribute: amountAttribute as AnyAttribute
}
const reasonInput: ResolvedUserResult = {
  _id: reason,
  name: 'Reason',
  key: 'reason',
  type: { _class: core.class.TypeString, label: core.string.String },
  attribute: reasonAttribute as AnyAttribute
}

describe('ToDo result visibility', () => {
  it('uses the current linked input even when it is empty or differs from the stored card value', () => {
    const results = [amountInput, reasonInput]
    expect(getVisibleResults(results, { [amount]: 100000 }, hierarchy as Hierarchy, doc)).toEqual(results)
    expect(
      getVisibleResults(results, { [amount]: 90000, [reason]: 'a previous draft' }, hierarchy as Hierarchy, doc)
    ).toEqual([amountInput])
    expect(getVisibleResults(results, { [amount]: undefined }, hierarchy as Hierarchy, doc)).toEqual([amountInput])
  })

  it('uses the stored card value when there is no input for the source', () => {
    expect(getVisibleResults([reasonInput], {}, hierarchy as Hierarchy, doc)).toEqual([reasonInput])
  })

  it('matches a false flag in the form using the linked result field', () => {
    const decision = 'decision-result' as ContextId
    const decisionAttribute: Partial<AnyAttribute> = { name: 'decision', attributeOf: core.class.Doc }
    const explanation: AnyAttribute = { ...(reasonAttribute as AnyAttribute), visibleIf: { decision: false } }
    const confirmed: ResolvedUserResult = {
      _id: decision,
      name: 'Confirmed',
      key: 'decision',
      type: { _class: core.class.TypeBoolean, label: core.string.Boolean },
      attribute: decisionAttribute as AnyAttribute
    }
    const results = [confirmed, { ...reasonInput, attribute: explanation }]
    expect(getVisibleResults(results, { [decision]: false }, hierarchy as Hierarchy, doc)).toEqual(results)
    expect(getVisibleResults(results, { [decision]: true }, hierarchy as Hierarchy, doc)).toEqual([confirmed])
    expect(getVisibleResults(results, { [decision]: undefined }, hierarchy as Hierarchy, doc)).toEqual([confirmed])
  })
})
