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

import { type DisplayDocUpdateMessage, type DocUpdateMessage } from '@hcengineering/activity'
import core, { type Ref } from '@hcengineering/core'

import {
  hasValuePlaceholders,
  markupUpdatesProjection,
  loadAttributeValues,
  prevValueNotLoaded,
  valueNotLoaded,
  withValuePlaceholders
} from '../lazyAttributeValues'

function update (id: string, attributeUpdates: any): DocUpdateMessage {
  return { _id: id as Ref<DocUpdateMessage>, action: 'update', attributeUpdates } as unknown as DocUpdateMessage
}

const projected = { attrKey: 'content', attrClass: core.class.TypeMarkup, added: [], removed: [], isMixin: false }

describe('lazy attribute values', () => {
  it('puts placeholders into messages loaded without values', () => {
    const [message] = withValuePlaceholders([update('m1', projected)])

    expect(message.attributeUpdates?.set).toEqual([valueNotLoaded])
    expect(message.attributeUpdates?.prevValue).toBe(prevValueNotLoaded)
    expect(message.attributeUpdates?.attrKey).toBe('content')
    expect(hasValuePlaceholders(message.attributeUpdates?.set[0], message.attributeUpdates?.prevValue)).toBe(true)
  })

  it('restores collections a projection may leave out', () => {
    const { added, removed, ...rest } = projected
    const [message] = withValuePlaceholders([update('m1', rest)])

    expect(message.attributeUpdates?.added).toEqual([])
    expect(message.attributeUpdates?.removed).toEqual([])
  })

  it('keeps messages that came with their values', () => {
    const full = update('m1', { ...projected, set: ['new'], prevValue: 'old' })
    const noUpdates = update('m2', undefined)
    const result = withValuePlaceholders([full, noUpdates])

    expect(result[0]).toBe(full)
    expect(result[1]).toBe(noUpdates)
    expect(hasValuePlaceholders('new', 'old')).toBe(false)
  })

  it('loads both values of a single message with one request', async () => {
    const requested: any[] = []
    const values = await loadAttributeValues(
      async (_class, query, options) => {
        requested.push({ query, options })
        return [update('m1', { ...projected, set: ['new'], prevValue: 'old' })]
      },
      update('m1', projected),
      { value: valueNotLoaded, prevValue: prevValueNotLoaded }
    )

    expect(requested).toEqual([{ query: { _id: { $in: ['m1'] } }, options: { showArchived: true } }])
    expect(values).toEqual({ value: 'new', prevValue: 'old' })
  })

  it('takes the previous value from the first of the combined messages', async () => {
    const message: DisplayDocUpdateMessage = {
      ...update('m3', projected),
      combinedMessagesIds: ['m1', 'm2', 'm3'] as Array<Ref<DocUpdateMessage>>
    }
    const requested: any[] = []
    const values = await loadAttributeValues(
      async (_class, query, options) => {
        requested.push({ query, options })
        return [
          update('m3', { ...projected, set: ['third'], prevValue: 'second' }),
          update('m1', { ...projected, set: ['first'], prevValue: 'initial' })
        ]
      },
      message,
      { value: valueNotLoaded, prevValue: prevValueNotLoaded }
    )

    expect(requested).toEqual([{ query: { _id: { $in: ['m3', 'm1'] } }, options: { showArchived: true } }])
    expect(values).toEqual({ value: 'third', prevValue: 'initial' })
  })

  it('loads only the missing value', async () => {
    const message: DisplayDocUpdateMessage = {
      ...update('m2', projected),
      combinedMessagesIds: ['m1', 'm2'] as Array<Ref<DocUpdateMessage>>
    }
    const requested: any[] = []
    const values = await loadAttributeValues(
      async (_class, query, options) => {
        requested.push({ query, options })
        return [update('m1', { ...projected, set: ['first'], prevValue: 'initial' })]
      },
      message,
      { value: 'live', prevValue: prevValueNotLoaded }
    )

    expect(requested).toEqual([{ query: { _id: { $in: ['m1'] } }, options: { showArchived: true } }])
    expect(values).toEqual({ value: 'live', prevValue: 'initial' })
  })

  it('projection leaves out only the values', () => {
    const keys = Object.keys(markupUpdatesProjection ?? {})

    expect(keys.includes('attributeUpdates.attrClass')).toBe(true)
    expect(keys.includes('reactions')).toBe(true)
    expect(keys.some((key) => key === 'attributeUpdates' || /^attributeUpdates\.(set|prevValue)$/.test(key))).toBe(
      false
    )
  })

  it('projection stays the same after LiveQuery adds its fields', () => {
    // LiveQuery.query() replaces options.projection with this; equal options avoid a re-subscription.
    const extended = { ...markupUpdatesProjection, _class: 1, space: 1, modifiedOn: 1 }

    expect(Object.keys(extended).length).toBe(Object.keys(markupUpdatesProjection ?? {}).length)
  })

  it('does not request anything when values are present', async () => {
    let calls = 0
    const values = await loadAttributeValues(
      async () => {
        calls++
        return []
      },
      update('m1', projected),
      { value: 'new', prevValue: 'old' }
    )

    expect(calls).toBe(0)
    expect(values).toEqual({ value: 'new', prevValue: 'old' })
  })
})
