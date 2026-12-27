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
  import { IconClose, type PopupAlignment, showPopup, tooltip } from '@hcengineering/ui'
  import view, { type IconProps } from '@hcengineering/view'
  import { IconPicker } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'

  import chunter from '../plugin'
  import ChannelIcon from './ChannelIcon.svelte'

  export let icon: IconProps['icon'] = undefined
  export let color: IconProps['color'] = undefined
  export let isPrivate: boolean = false
  export let readonly: boolean = false
  export let size: 'large' | 'medium' = 'medium'
  export let popupSide: 'auto' | 'left' = 'auto'

  const dispatch = createEventDispatcher<{ change: IconProps }>()

  let tile: HTMLButtonElement

  $: hasEmoji = icon === view.ids.IconWithEmoji && color !== undefined

  function getAlignment (): PopupAlignment {
    if (popupSide === 'auto') return tile
    return { getBoundingClientRect: () => tile.getBoundingClientRect(), position: { v: 'top', h: 'left' } }
  }

  function choose (): void {
    showPopup(
      IconPicker,
      {
        icon,
        color,
        showEmoji: true,
        showColor: false,
        resetLabel: hasEmoji ? chunter.string.RemoveIcon : undefined
      },
      getAlignment(),
      (res?: IconProps | null) => {
        if (res == null) return
        if (res.icon == null || res.color == null) {
          dispatch('change', { icon: undefined, color: undefined })
          return
        }
        dispatch('change', { icon: res.icon, color: res.color })
      }
    )
  }

  function reset (): void {
    dispatch('change', { icon: undefined, color: undefined })
  }
</script>

<div class="icon-editor {size}">
  <button
    bind:this={tile}
    class="icon-editor__tile"
    class:hasEmoji
    disabled={readonly}
    data-id="channel-icon"
    use:tooltip={readonly ? undefined : { label: hasEmoji ? chunter.string.ChangeIcon : chunter.string.ChooseIcon }}
    on:click={choose}
  >
    <ChannelIcon value={{ icon, color, private: isPrivate }} {size} />
  </button>
  {#if hasEmoji && !readonly}
    <button
      class="icon-editor__reset"
      data-id="channel-icon-reset"
      use:tooltip={{ label: chunter.string.RemoveIcon }}
      on:click={reset}
    >
      <IconClose size={'x-small'} />
    </button>
  {/if}
</div>

<style lang="scss">
  .icon-editor {
    position: relative;
    flex-shrink: 0;

    &.large .icon-editor__tile {
      width: 2.75rem;
      height: 2.75rem;
    }
    &.medium .icon-editor__tile {
      width: 2.25rem;
      height: 2.25rem;
    }

    &__tile {
      display: flex;
      justify-content: center;
      align-items: center;
      padding: 0;
      color: var(--global-secondary-TextColor);
      background-color: var(--global-surface-01-BackgroundColor);
      border: 1.5px dashed var(--theme-trans-color);
      border-radius: var(--medium-focus-BorderRadius);
      outline: none;
      cursor: pointer;

      &.hasEmoji {
        border: 1px solid var(--global-surface-01-BorderColor);
      }
      &:hover:not(:disabled) {
        background-color: var(--global-ui-highlight-BackgroundColor);
        border-color: var(--global-focus-BorderColor);
      }
      &:focus-visible {
        border-color: var(--global-focus-BorderColor);
      }
      &:disabled {
        border-style: solid;
        cursor: default;
      }
    }
    &__reset {
      position: absolute;
      z-index: 1;
      top: calc(var(--spacing-0_75) * -1);
      right: calc(var(--spacing-0_75) * -1);
      display: none;
      justify-content: center;
      align-items: center;
      padding: 0;
      width: 1.25rem;
      height: 1.25rem;
      color: var(--global-primary-TextColor);
      background-color: var(--global-surface-02-BackgroundColor);
      border: none;
      border-radius: 50%;
      box-shadow:
        0 0 0 1px var(--global-surface-01-BorderColor),
        0 1px 3px rgba(0, 0, 0, 0.15);
      outline: none;
      cursor: pointer;

      &:hover {
        color: var(--theme-error-color);
      }
      &:focus-visible {
        box-shadow: 0 0 0 1.5px var(--global-focus-BorderColor);
      }
    }
    &:hover &__reset,
    &:focus-within &__reset {
      display: flex;
    }
  }
</style>
