<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import core, { AnyAttribute } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { RelatedContext, SelectedContext } from '@hcengineering/process'
  import { Label, resizeObserver, Scroller } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import { getDefaultArrayAggregate, getRelationReduceFunc, getValueReduceFunc } from '../../utils'

  export let context: RelatedContext
  export let target: AnyAttribute
  export let onSelect: (val: SelectedContext) => void
  export let onRelation: (() => void) | undefined = undefined

  const client = getClient()

  const dispatch = createEventDispatcher()

  const elements: HTMLButtonElement[] = []

  $: relationAttributes = context.relationAttributes ?? []
  $: attributesOffset = onRelation !== undefined ? 1 : 0
  $: relationAttributesOffset = attributesOffset + context.attributes.length

  const keyDown = (event: KeyboardEvent, index: number): void => {
    const visible = elements.filter((element) => element?.isConnected)
    if (event.key === 'ArrowDown' && visible.length > 0) {
      const pos = visible.indexOf(elements[index])
      visible[(pos + 1) % visible.length]?.focus()
    }

    if (event.key === 'ArrowUp' && visible.length > 0) {
      const pos = visible.indexOf(elements[index])
      visible[(visible.length + pos - 1) % visible.length]?.focus()
    }

    if (event.key === 'ArrowLeft') {
      dispatch('close')
    }
  }

  function onAttribute (attr: AnyAttribute, relationAttr: boolean = false): void {
    const reduceFunc = getRelationReduceFunc(client, context.association)
    const aggregate = reduceFunc !== undefined ? getDefaultArrayAggregate(client, attr, target) : undefined
    const valueFunc = aggregate ?? getValueReduceFunc(attr, target)
    onSelect({
      type: 'relation',
      key: attr.name,
      association: context.association,
      direction: context.direction,
      name: context.name,
      ...(relationAttr ? { relationAttr: true } : {}),
      functions: valueFunc !== undefined ? [valueFunc] : [],
      sourceFunction: aggregate === undefined ? reduceFunc : undefined
    })
  }
</script>

<div class="selectPopup" use:resizeObserver={() => dispatch('changeContent')}>
  <div class="menu-space" />
  <Scroller>
    {#if onRelation !== undefined}
      <!-- svelte-ignore a11y-mouse-events-have-key-events -->
      <button
        bind:this={elements[0]}
        on:keydown={(event) => {
          keyDown(event, 0)
        }}
        on:mouseover={() => {
          elements[0]?.focus()
        }}
        on:click={() => {
          onRelation?.()
        }}
        class="menu-item"
      >
        <span class="overflow-label pr-1">
          {context.name}
        </span>
      </button>
      {#if context.attributes.length > 0 || relationAttributes.length > 0}
        <div class="menu-separator" />
      {/if}
    {/if}
    {#each context.attributes as attr, i}
      <!-- svelte-ignore a11y-mouse-events-have-key-events -->
      <button
        bind:this={elements[attributesOffset + i]}
        on:keydown={(event) => {
          keyDown(event, attributesOffset + i)
        }}
        on:mouseover={() => {
          elements[attributesOffset + i]?.focus()
        }}
        on:click={() => {
          onAttribute(attr)
        }}
        class="menu-item"
      >
        <span class="overflow-label pr-1">
          <Label label={attr.label} />
        </span>
      </button>
    {/each}
    {#if relationAttributes.length > 0}
      {#if context.attributes.length > 0}
        <div class="menu-separator" />
      {/if}
      <div class="menu-group__header default-cursor">
        <Label label={core.string.Relation} />
      </div>
      {#each relationAttributes as attr, i}
        <!-- svelte-ignore a11y-mouse-events-have-key-events -->
        <button
          bind:this={elements[relationAttributesOffset + i]}
          on:keydown={(event) => {
            keyDown(event, relationAttributesOffset + i)
          }}
          on:mouseover={() => {
            elements[relationAttributesOffset + i]?.focus()
          }}
          on:click={() => {
            onAttribute(attr, true)
          }}
          class="menu-item"
        >
          <span class="overflow-label pr-1">
            <Label label={attr.label} />
          </span>
        </button>
      {/each}
    {/if}
  </Scroller>
  <div class="menu-space" />
</div>
