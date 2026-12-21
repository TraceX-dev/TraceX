<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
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

  import Toggle from './Toggle.svelte'
  import Label from './Label.svelte'
  import { tooltip } from '../tooltips'
  import { createEventDispatcher } from 'svelte'

  export let label: IntlString
  export let description: IntlString | undefined = undefined
  export let on: boolean = false
  export let disabled: boolean = false
  export let truncate: boolean = false
  export let align: 'center' | 'top' = 'center'
  export let strong: boolean = false

  const dispatch = createEventDispatcher()
</script>

<div class="flex-between w-full min-w-0" class:top={align === 'top'}>
  <div class="caption" class:truncate class:strong use:tooltip={truncate ? { label } : undefined}>
    <Label {label} />
    {#if description}
      <span><Label label={description} /></span>
    {/if}
  </div>
  <div class="flex-no-shrink toggle">
    <Toggle
      bind:on
      {disabled}
      on:change={() => {
        dispatch('change', on)
      }}
    />
  </div>
</div>

<style lang="scss">
  .top {
    align-items: flex-start;

    .toggle {
      margin-top: 0.125rem;
    }
  }
  .caption {
    flex: 1;
    min-width: 0;
    margin-right: 1rem;
    color: var(--caption-color);
    -webkit-user-select: none;
    user-select: none;

    &.truncate {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    &.strong {
      font-weight: 600;

      span {
        margin-top: 0.25rem;
        font-weight: 400;
      }
    }

    span {
      display: block;
      font-size: 0.75rem;
      color: var(--dark-color);
    }
  }
</style>
