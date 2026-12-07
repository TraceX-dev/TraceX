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
  type Data,
  type Doc,
  type DocumentUpdate,
  Hierarchy,
  type Ref,
  TxFactory,
  TxProcessor
} from '@hcengineering/core'
import { isFieldRecalculation, type TriggerControl } from '@hcengineering/server-core'
import resources from '../index'

const PLAIN_TYPE = 'test:class:Plain' as Ref<Class<Doc>>
const CALCULATED_TYPE = 'test:class:Calculated' as Ref<Class<Doc>>
const CARD_ID = 'test:card' as Ref<Doc>

describe('calculated fields trigger', () => {
  it('coalesces card edits and skips its own writes', async () => {
    const txFactory = new TxFactory(core.account.System, true)
    const hierarchy = new Hierarchy()
    const attr: Data<AnyAttribute> = {
      name: 'total',
      label: core.string.Name,
      attributeOf: CALCULATED_TYPE,
      type: { _class: core.class.TypeNumber, label: core.string.Number },
      formula: '1 + 2'
    }
    const total = TxProcessor.createDoc2Doc(txFactory.createTxCreateDoc(core.class.Attribute, core.space.Model, attr))
    jest.spyOn(hierarchy, 'hasClass').mockReturnValue(true)
    jest.spyOn(hierarchy, 'getAllPossibleMixins').mockReturnValue([])
    jest
      .spyOn(hierarchy, 'getAllAttributes')
      .mockImplementation((clazz) => new Map(clazz === CALCULATED_TYPE ? [[total.name, total]] : []))
    const control: Partial<TriggerControl> = { hierarchy, txFactory }
    const trigger = (await resources()).trigger.RecalculateCardFields
    const operations: DocumentUpdate<Doc> & { _class: Ref<Class<Doc>> } = { _class: CALCULATED_TYPE }
    const changeType = txFactory.createTxUpdateDoc(PLAIN_TYPE, core.space.Workspace, CARD_ID, operations)
    const edit = txFactory.createTxUpdateDoc(CALCULATED_TYPE, core.space.Workspace, CARD_ID, {})
    await expect(trigger([changeType], control as TriggerControl)).resolves.toHaveLength(1)
    const result = await trigger([changeType, edit], control as TriggerControl)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ objectId: CARD_ID, operations: {} })
    expect(isFieldRecalculation(result[0])).toBe(true)
    await expect(trigger(result, control as TriggerControl)).resolves.toEqual([])
  })
})
