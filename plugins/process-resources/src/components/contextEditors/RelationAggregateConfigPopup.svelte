<!--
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
-->
<script lang="ts">
  import core, { type AnyAttribute, type Association, type Class, type Doc, type Ref } from '@hcengineering/core'
  import { getEmbeddedLabel, translate } from '@hcengineering/platform'
  import presentation, { Card, getClient } from '@hcengineering/presentation'
  import {
    type DropdownIntlItem,
    type DropdownTextItem,
    DropdownLabels,
    DropdownLabelsIntl,
    themeStore
  } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../../plugin'

  type AggregateOp = 'sum' | 'avg' | 'min' | 'max' | 'product'
  type ArithmeticOp = 'multiply' | 'add' | 'subtract' | 'divide'

  export let association: Ref<Association>
  export let targetClass: Ref<Class<Doc>>
  export let label: string
  export let aggregate: AggregateOp = 'sum'
  export let leftSource: 'target' | 'relation' | undefined = undefined
  export let leftKey: string | undefined = undefined
  export let operator: ArithmeticOp = 'multiply'
  export let rightSource: 'target' | 'relation' | undefined = undefined
  export let rightKey: string | undefined = undefined

  const dispatch = createEventDispatcher()
  const hierarchy = getClient().getHierarchy()

  function getNumericAttributes (_class: Ref<Class<Doc>>, ownOnly: boolean): AnyAttribute[] {
    if (!hierarchy.hasClass(_class)) return []
    return Array.from(hierarchy.getAllAttributes(_class).values()).filter(
      (attr) =>
        attr.hidden !== true &&
        attr.label !== undefined &&
        attr.type._class === core.class.TypeNumber &&
        (!ownOnly || attr.attributeOf === _class)
    )
  }

  const targetAttrs = getNumericAttributes(targetClass, false)
  const relationAttrs = getNumericAttributes(association, true)

  const encodeField = (source: 'target' | 'relation', key: string): string => `${source}:${key}`

  function decodeField (id: string | undefined): { source: 'target' | 'relation', key: string } | undefined {
    if (id === undefined) return undefined
    const sep = id.indexOf(':')
    if (sep === -1) return undefined
    const source = id.slice(0, sep)
    const key = id.slice(sep + 1)
    if ((source !== 'target' && source !== 'relation') || key === '') return undefined
    return { source, key }
  }

  let selectedLeft: string | undefined =
    leftSource !== undefined && leftKey !== undefined
      ? encodeField(leftSource, leftKey)
      : targetAttrs[0] !== undefined
        ? encodeField('target', targetAttrs[0].name)
        : relationAttrs[0] !== undefined
          ? encodeField('relation', relationAttrs[0].name)
          : undefined

  let selectedRight: string | undefined =
    rightSource !== undefined && rightKey !== undefined
      ? encodeField(rightSource, rightKey)
      : relationAttrs[0] !== undefined
        ? encodeField('relation', relationAttrs[0].name)
        : targetAttrs[0] !== undefined
          ? encodeField('target', targetAttrs[0].name)
          : undefined

  const aggregateItems: Array<DropdownIntlItem<AggregateOp>> = [
    { id: 'sum', label: plugin.string.ArraySum },
    { id: 'avg', label: plugin.string.ArrayAverage },
    { id: 'min', label: plugin.string.ArrayMin },
    { id: 'max', label: plugin.string.ArrayMax },
    { id: 'product', label: plugin.string.ArrayProduct }
  ]

  const operatorItems: Array<DropdownIntlItem<ArithmeticOp>> = [
    { id: 'multiply', label: plugin.string.Multiply },
    { id: 'add', label: plugin.string.Add },
    { id: 'subtract', label: plugin.string.Subtract },
    { id: 'divide', label: plugin.string.Divide }
  ]

  let fieldItems: DropdownTextItem[] = []

  async function buildFieldItems (lang: string): Promise<void> {
    const relationPrefix = await translate(core.string.Relation, {}, lang)
    const targetList: DropdownTextItem[] = await Promise.all(
      targetAttrs.map(async (attr) => ({
        id: encodeField('target', attr.name),
        label: await translate(attr.label, {}, lang)
      }))
    )
    const relationList: DropdownTextItem[] = await Promise.all(
      relationAttrs.map(async (attr) => ({
        id: encodeField('relation', attr.name),
        label: `${relationPrefix}: ${await translate(attr.label, {}, lang)}`
      }))
    )
    fieldItems = [...targetList, ...relationList]
  }

  $: void buildFieldItems($themeStore.language)

  $: leftDecoded = decodeField(selectedLeft)
  $: rightDecoded = decodeField(selectedRight)
  $: canSave = leftDecoded !== undefined && rightDecoded !== undefined

  function save (): void {
    if (leftDecoded === undefined || rightDecoded === undefined) return
    dispatch('close', {
      aggregate,
      leftSource: leftDecoded.source,
      leftKey: leftDecoded.key,
      operator,
      rightSource: rightDecoded.source,
      rightKey: rightDecoded.key
    })
  }
</script>

<Card
  on:close
  width={'small'}
  label={getEmbeddedLabel(label)}
  {canSave}
  okAction={save}
  okLabel={presentation.string.Save}
>
  <div class="flex-col flex-gap-2">
    <DropdownLabelsIntl items={aggregateItems} bind:selected={aggregate} width={'100%'} justify={'left'} />
    <DropdownLabels
      items={fieldItems}
      selected={selectedLeft}
      kind={'regular'}
      showDropdownIcon
      width={'100%'}
      justify={'left'}
      on:selected={(e) => {
        selectedLeft = e.detail
      }}
    />
    <DropdownLabelsIntl items={operatorItems} bind:selected={operator} width={'100%'} justify={'left'} />
    <DropdownLabels
      items={fieldItems}
      selected={selectedRight}
      kind={'regular'}
      showDropdownIcon
      width={'100%'}
      justify={'left'}
      on:selected={(e) => {
        selectedRight = e.detail
      }}
    />
  </div>
</Card>
