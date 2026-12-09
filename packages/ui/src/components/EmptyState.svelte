<!--
// Copyright © 2026 Hardcore Engineering Inc.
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
  import ui from '../plugin'
  import Label from './Label.svelte'

  export let title: IntlString = ui.string.NoItems
  export let description: IntlString | undefined = ui.string.NoItemsDescription
  // Draw a border around the placeholder, for views that have no frame of their own
  export let framed: boolean = false
</script>

<div class="empty-state" class:framed>
  <div class="icon">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M3.75 13.5 6.4 5.6a1.5 1.5 0 0 1 1.42-1.02h8.36A1.5 1.5 0 0 1 17.6 5.6l2.65 7.9v4.25a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5z"
      />
      <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 13.5h4.5l1.25 2.25h5l1.25-2.25h4.5" />
    </svg>
  </div>
  <span class="title"><Label label={title} /></span>
  {#if description !== undefined}
    <span class="description"><Label label={description} /></span>
  {/if}
</div>

<style lang="scss">
  .empty-state {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    padding: 3rem 1rem;
    min-height: 16rem;
    text-align: center;

    &.framed {
      border: 1px solid var(--theme-list-border-color);
      border-radius: 0.5rem;
    }
  }
  .icon {
    display: flex;
    justify-content: center;
    align-items: center;
    margin-bottom: 1rem;
    width: 3rem;
    height: 3rem;
    color: var(--theme-dark-color);
    background-color: var(--theme-table-header-color);
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.75rem;
  }
  .title {
    margin-bottom: 0.375rem;
    font-weight: 600;
    font-size: 0.9375rem;
    color: var(--theme-caption-color);
  }
  .description {
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
</style>
