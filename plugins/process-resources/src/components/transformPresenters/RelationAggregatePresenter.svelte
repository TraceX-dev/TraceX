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
  import { type AnyAttribute, type Association, type Ref } from '@hcengineering/core'
  import { type IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { type Process, type SelectedContextFunc } from '@hcengineering/process'
  import { Label } from '@hcengineering/ui'
  import plugin from '../../plugin'

  export let process: Process | undefined = undefined
  export let contextValue: SelectedContextFunc

  const client = getClient()
  const hierarchy = client.getHierarchy()

  const aggregateLabels: Record<string, IntlString> = {
    sum: plugin.string.ArraySum,
    avg: plugin.string.ArrayAverage,
    min: plugin.string.ArrayMin,
    max: plugin.string.ArrayMax,
    product: plugin.string.ArrayProduct
  }

  const operatorSymbols: Record<string, string> = {
    multiply: '×',
    add: '+',
    subtract: '−',
    divide: '÷'
  }

  function resolveAttr (
    assoc: Association | undefined,
    direction: string | undefined,
    source: unknown,
    rawKey: unknown
  ): AnyAttribute | undefined {
    if (assoc === undefined || typeof rawKey !== 'string' || rawKey === '') return undefined
    const key = process?.bindings?.[rawKey] ?? rawKey
    const owner = source === 'relation' ? assoc._id : direction === 'A' ? assoc.classA : assoc.classB
    if (!hierarchy.hasClass(owner)) return undefined
    return hierarchy.findAttribute(owner, key)
  }

  $: props = contextValue.props ?? {}
  $: assocId = (
    typeof props.association === 'string' ? (process?.bindings?.[props.association] ?? props.association) : undefined
  ) as Ref<Association> | undefined
  $: assoc = assocId !== undefined ? client.getModel().findObject(assocId) : undefined
  $: displayName = props.name ?? (assoc !== undefined ? (props.direction === 'A' ? assoc.nameA : assoc.nameB) : '')
  $: aggregateLabel = aggregateLabels[String(props.aggregate)] ?? plugin.string.RelationAggregate
  $: opSymbol = operatorSymbols[String(props.operator)] ?? '×'
  $: leftAttr = resolveAttr(assoc, props.direction, props.leftSource, props.leftKey)
  $: rightAttr = resolveAttr(assoc, props.direction, props.rightSource, props.rightKey)
</script>

<div>
  <Label label={aggregateLabel} />: {displayName}
  {#if leftAttr !== undefined || props.leftKey !== undefined}
    {' '}(
    {#if leftAttr !== undefined}<Label label={leftAttr.label} />{:else}{props.leftKey}{/if}
    {' '}{opSymbol}{' '}
    {#if rightAttr !== undefined}<Label label={rightAttr.label} />{:else}{props.rightKey}{/if})
  {/if}
</div>
