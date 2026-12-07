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
  import { createEventDispatcher } from 'svelte'
  import ui from '../plugin'
  import Label from './Label.svelte'

  /** Number of all selected values. */
  export let selectedCount: number
  /** Number of displayed items the action is applied to. */
  export let totalCount: number
  /** Whether all displayed items are selected. */
  export let allSelected: boolean
  /** Whether displayed items are search results, so the counter and the action refer to them only. */
  export let isSearch: boolean = false

  const dispatch = createEventDispatcher<{ selectAll: undefined, deselectAll: undefined }>()

  $: selectLabel = isSearch ? ui.string.SelectCount : ui.string.SelectAll
  $: deselectLabel = isSearch ? ui.string.DeselectCount : ui.string.DeselectAll

  function handleClick (): void {
    dispatch(allSelected ? 'deselectAll' : 'selectAll')
  }
</script>

<div class="flex-between px-2">
  <span class="overflow-label content-dark-color mr-2">
    {#if !isSearch}
      <Label label={ui.string.SelectedCount} params={{ count: selectedCount }} />
    {:else if totalCount > 0}
      <Label label={ui.string.ResultsCount} params={{ count: totalCount }} />
    {:else}
      <Label label={ui.string.NoResults} />
    {/if}
  </span>
  {#if totalCount > 0}
    <button type="button" class="action" data-id="btnSelectAll" on:click={handleClick}>
      <Label label={allSelected ? deselectLabel : selectLabel} params={{ count: totalCount }} />
    </button>
  {/if}
</div>

<style lang="scss">
  .action {
    flex-shrink: 0;
    padding: 0;
    color: var(--theme-link-color);
    white-space: nowrap;
    background: none;
    border: none;
    cursor: pointer;

    &:hover,
    &:focus-visible {
      text-decoration: underline;
    }
  }
</style>
