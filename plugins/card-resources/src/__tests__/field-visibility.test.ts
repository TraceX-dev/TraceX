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

import type { Card, MasterTag } from '@hcengineering/card'
import { type AnyAttribute, type Data, type Hierarchy, type Ref } from '@hcengineering/core'
import { getVisibleCreateData } from '../field-visibility'

const type = 'purchase' as Ref<MasterTag>
const amount: Partial<AnyAttribute> = { name: 'amount', defaultValue: 100000 }
const decision: Partial<AnyAttribute> = { name: 'decision', defaultValue: 'Rejected' }
const reason: Partial<AnyAttribute> = {
  attributeOf: type,
  name: 'reason',
  visibleIf: { amount: { $gte: 100000 }, decision: { $in: ['Rejected', 'Needs changes'] } }
}
const attributes = new Map([
  ['amount', amount as AnyAttribute],
  ['decision', decision as AnyAttribute],
  ['reason', reason as AnyAttribute]
])
const hierarchy: Partial<Hierarchy> = {
  getAllAttributes: () => attributes,
  getBaseClass: (owner) => owner,
  isDerived: () => true,
  findAttribute: (_owner, key) => attributes.get(key),
  isMixin: () => false
}

interface PurchaseData extends Partial<Data<Card>> {
  amount?: number
  decision?: string | null
  reason?: string
}

describe('card creation field visibility', () => {
  it('matches all query fields against current values and defaults', () => {
    const draft: PurchaseData = { amount: 90000, reason: 'Draft justification' }
    expect(getVisibleCreateData(hierarchy as Hierarchy, type, draft)).toEqual({ amount: 90000 })
    draft.amount = 100000
    expect(getVisibleCreateData(hierarchy as Hierarchy, type, draft)).toEqual(draft)
    draft.decision = 'Approved'
    expect(getVisibleCreateData(hierarchy as Hierarchy, type, draft)).toEqual({ amount: 100000, decision: 'Approved' })
  })

  it('preserves a cleared enum instead of falling back to its default', () => {
    const draft: PurchaseData = { decision: null, reason: 'Draft justification' }
    expect(getVisibleCreateData(hierarchy as Hierarchy, type, draft)).toEqual({ decision: null })
  })
})
