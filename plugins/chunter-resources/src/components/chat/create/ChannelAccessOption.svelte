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
  import type { Asset, IntlString } from '@hcengineering/platform'
  import { type AnySvelteComponent, Icon, Label } from '@hcengineering/ui'

  export let icon: Asset | AnySvelteComponent
  export let label: IntlString
  export let description: IntlString
  export let selected: boolean = false
  export let dataId: string | undefined = undefined
</script>

<button class="access-option" class:selected data-id={dataId} on:click>
  <span class="access-option__icon"><Icon {icon} size={'small'} /></span>
  <span class="flex-col flex-gap-1 min-w-0">
    <span class="font-medium-14 caption-color"><Label {label} /></span>
    <span class="text-sm content-dark-color"><Label label={description} /></span>
  </span>
</button>

<style lang="scss">
  .access-option {
    display: flex;
    justify-content: flex-start;
    align-items: flex-start;
    width: 100%;
    gap: var(--spacing-1_5);
    padding: var(--spacing-1_5);
    min-width: 0;
    text-align: left;
    background-color: transparent;
    border: 1px solid var(--global-ui-BorderColor);
    border-radius: var(--medium-BorderRadius);
    outline: none;
    cursor: pointer;

    &:hover:not(.selected) {
      background-color: var(--global-ui-hover-BackgroundColor);
    }
    &.selected {
      background-color: color-mix(in srgb, var(--global-focus-BorderColor) 5%, transparent);
      border-color: var(--global-focus-BorderColor);
      box-shadow: inset 0 0 0 0.5px var(--global-focus-BorderColor);

      .access-option__icon {
        color: var(--global-accent-TextColor);
        background-color: color-mix(in srgb, var(--global-focus-BorderColor) 12%, transparent);
        border-color: transparent;
      }
    }
    &:focus-visible {
      border-color: var(--global-focus-BorderColor);
      box-shadow: 0 0 0 1px var(--global-focus-BorderColor);
    }
    &__icon {
      display: flex;
      flex-shrink: 0;
      justify-content: center;
      align-items: center;
      width: var(--global-small-Size);
      height: var(--global-small-Size);
      color: var(--global-primary-TextColor);
      border: 1px solid var(--global-ui-BorderColor);
      border-radius: var(--small-BorderRadius);
    }
  }
</style>
