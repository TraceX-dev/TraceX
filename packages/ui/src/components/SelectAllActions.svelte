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

  /** Whether all items the action is applied to are selected. */
  export let allSelected: boolean
  /** Number of items to show in the label when the action is applied only to a part of them, e.g. search results. */
  export let count: number | undefined = undefined

  const dispatch = createEventDispatcher<{ selectAll: undefined, deselectAll: undefined }>()

  $: selectLabel = count !== undefined ? ui.string.SelectCount : ui.string.SelectAll
  $: deselectLabel = count !== undefined ? ui.string.DeselectCount : ui.string.DeselectAll

  function handleClick (): void {
    dispatch(allSelected ? 'deselectAll' : 'selectAll')
  }
</script>

<button type="button" class="action" data-id="btnSelectAll" on:click={handleClick}>
  <Label label={allSelected ? deselectLabel : selectLabel} params={{ count }} />
</button>

<style lang="scss">
  .action {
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
