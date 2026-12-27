<!--
// Copyright © 2020 Anticrm Platform Contributors.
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
  import type { IntlString } from '@hcengineering/platform'
  import { afterUpdate, createEventDispatcher } from 'svelte'
  import { deviceOptionsStore, resizeObserver } from '..'
  import { getDropdownRows } from '../dropdown-rows'
  import plugin from '../plugin'
  import type { DropdownTextItem } from '../types'
  import CheckBox from './CheckBox.svelte'
  import IconCheck from './icons/Check.svelte'
  import IconSearch from './icons/Search.svelte'
  import ListView from './ListView.svelte'
  import Icon from './Icon.svelte'
  import EditWithIcon from './EditWithIcon.svelte'
  import Label from './Label.svelte'

  export let placeholder: IntlString = plugin.string.SearchDots
  export let placeholderParam: any | undefined = undefined
  export let items: DropdownTextItem[]
  export let selected: DropdownTextItem['id'] | Array<DropdownTextItem['id']> | undefined = undefined
  export let multiselect: boolean = false
  export let enableSearch = true
  /** Lists the items selected on opening in a separate section at the top, until the popup is closed. */
  export let selectedFirst: boolean = false

  let search: string = ''
  const dispatch = createEventDispatcher()

  let selection = 0
  let list: ListView
  let scroll: HTMLElement | undefined
  let hasMore = false

  const pinnedIds = new Set(selectedFirst && selected !== undefined ? [selected].flat() : [])

  $: sectioned = selectedFirst || items.some((item) => item.group !== undefined)
  $: selectedCount = Array.isArray(selected) ? selected.length : undefined
  $: rows = getDropdownRows(
    items.filter((x) => x.label.toLowerCase().includes(search.toLowerCase())),
    pinnedIds
  )

  async function handleSelection (evt: Event | undefined, selection: number): Promise<void> {
    const item = rows[selection]?.item
    if (item == null) {
      return
    }
    if (multiselect && Array.isArray(selected)) {
      const set = new Set(selected)
      if (set.has(item.id)) {
        set.delete(item.id)
      } else {
        set.add(item.id)
      }
      selected = Array.from(set)
      dispatch('update', selected)
    } else {
      dispatch('close', item.id)
    }
  }

  function updateHasMore (): void {
    hasMore = scroll !== undefined && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 1
  }

  afterUpdate(updateHasMore)

  function onKeydown (key: KeyboardEvent): void {
    if (key.code === 'ArrowUp') {
      key.stopPropagation()
      key.preventDefault()
      list.select(selection - 1)
    }
    if (key.code === 'ArrowDown') {
      key.stopPropagation()
      key.preventDefault()
      list.select(selection + 1)
    }
    if (key.code === 'Enter') {
      key.preventDefault()
      key.stopPropagation()
      handleSelection(key, selection)
    }
  }

  function isSelected (
    selected: DropdownTextItem['id'] | Array<DropdownTextItem['id']> | undefined,
    item: DropdownTextItem
  ): boolean {
    if (Array.isArray(selected)) {
      return selected.includes(item.id)
    } else {
      return item.id === selected
    }
  }
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="selectPopup"
  class:sectioned
  on:keydown={onKeydown}
  use:resizeObserver={() => {
    updateHasMore()
    dispatch('changeContent')
  }}
>
  {#if enableSearch}
    <div class="header">
      <EditWithIcon
        icon={IconSearch}
        size={'large'}
        width={'100%'}
        autoFocus={!$deviceOptionsStore.isMobile}
        bind:value={search}
        {placeholder}
        {placeholderParam}
        on:change
      />
    </div>
  {/if}
  <div
    bind:this={scroll}
    class="scroll"
    class:mt-2={!enableSearch}
    class:fade={sectioned && hasMore}
    on:scroll={updateHasMore}
  >
    <div class="box">
      <ListView bind:this={list} count={rows.length} bind:selection>
        <svelte:fragment slot="category" let:item={idx}>
          {@const row = rows[idx]}
          {#if row?.startsSection}
            {#if idx > 0 && rows[idx - 1].pinned}<div class="menu-separator" />{/if}
            {#if row.pinned}
              <div class="sectionHeader flex-row-center flex-gap-2 text-sm font-medium content-dark-color">
                <span class="overflow-label flex-grow"><Label label={plugin.string.Selected} /></span>
                {#if selectedCount !== undefined}<span>{selectedCount}</span>{/if}
              </div>
            {:else if row.item.group !== undefined}
              <div class="sectionHeader flex-row-center flex-gap-2 text-sm font-medium content-dark-color">
                {#if row.item.group.icon !== undefined}
                  <Icon icon={row.item.group.icon} size={'small'} />
                {/if}
                <span class="overflow-label"><Label label={row.item.group.label} /></span>
              </div>
            {/if}
          {/if}
        </svelte:fragment>
        <svelte:fragment slot="item" let:item={idx}>
          {@const item = rows[idx].item}
          {@const checked = isSelected(selected, item)}

          <button class="menu-item withList w-full" on:click={(event) => handleSelection(event, idx)}>
            {#if sectioned && multiselect}
              <div class="flex-center flex-no-shrink w-4 mr-2">
                <CheckBox {checked} kind={'primary'} disabled />
              </div>
            {/if}
            <div class="label overflow-label flex-grow">{item.label}</div>
            {#if rows[idx].pinned && item.group !== undefined}
              <span class="flex-no-shrink ml-2 text-sm content-dark-color"><Label label={item.group.label} /></span>
            {/if}
            {#if !sectioned || !multiselect}
              <div class="check">
                {#if checked}
                  <Icon icon={IconCheck} size={'small'} />
                {/if}
              </div>
            {/if}
          </button>
        </svelte:fragment>
      </ListView>
      {#if sectioned && rows.length === 0}
        <div class="flex-center p-4 content-dark-color"><Label label={plugin.string.NoResults} /></div>
      {/if}
    </div>
  </div>
  <div class="menu-space" />
</div>

<style lang="scss">
  .sectioned {
    min-width: 17rem;

    .menu-item {
      min-height: 2rem;
    }
    .scroll::-webkit-scrollbar {
      width: 6px;
    }
    .scroll.fade::after {
      content: '';
      position: sticky;
      bottom: 0;
      display: block;
      height: 1.5rem;
      margin-top: -1.5rem;
      background: linear-gradient(to top, var(--theme-popup-color), transparent);
      pointer-events: none;
    }
  }
  .sectionHeader {
    min-height: 1.75rem;
    padding: 0 1rem;
  }
</style>
