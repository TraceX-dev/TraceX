<!--
// Copyright © 2024 Hardcore Engineering Inc.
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
  import { Icon, IconSize } from '@hcengineering/ui'
  import chunter, { Channel } from '@hcengineering/chunter'
  import { Ref } from '@hcengineering/core'
  import { createQuery, IconWithEmoji } from '@hcengineering/presentation'
  import view from '@hcengineering/view'
  import Lock from './icons/Lock.svelte'

  export let value: Pick<Channel, 'icon' | 'color' | 'private'> | undefined = undefined
  // For places that keep only the id or a stale copy, e.g. saved tabs.
  export let _id: Ref<Channel> | undefined = undefined
  export let size: IconSize = 'small'
  export let fill: string | undefined = 'currentColor'
  export let showLockBadge: boolean = true

  const query = createQuery()
  let loaded: Channel | undefined = undefined

  $: if (_id !== undefined) {
    query.query(chunter.class.Channel, { _id }, (res) => {
      loaded = res[0]
    })
  } else {
    query.unsubscribe()
    loaded = undefined
  }

  let channel: Pick<Channel, 'icon' | 'color' | 'private'> | undefined
  $: channel = loaded ?? value

  // Sizes of IconWithEmoji.
  const emojiSizes: Partial<Record<IconSize, string>> = {
    'x-small': '0.75rem',
    smaller: '0.875rem',
    small: '1rem',
    medium: '1.25rem',
    large: '1.5rem'
  }
  $: emojiSize = emojiSizes[size] ?? '1rem'
</script>

{#if channel?.icon === view.ids.IconWithEmoji && channel.color !== undefined}
  {#if channel.private && showLockBadge}
    <span class="private-emoji" style:--channel-icon-size={emojiSize}>
      <IconWithEmoji icon={channel.color} {size} />
      <span class="lock-badge">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </span>
    </span>
  {:else}
    <IconWithEmoji icon={channel.color} {size} />
  {/if}
{:else if channel?.private}
  <Lock {size} {fill} />
{:else}
  <Icon icon={chunter.icon.Hashtag} {size} {fill} />
{/if}

<style lang="scss">
  .private-emoji {
    position: relative;
    display: flex;
    flex-shrink: 0;
  }
  .lock-badge {
    position: absolute;
    right: calc(var(--channel-icon-size) * -0.3);
    bottom: calc(var(--channel-icon-size) * -0.3);
    display: flex;
    justify-content: center;
    align-items: center;
    width: calc(var(--channel-icon-size) * 0.7);
    height: calc(var(--channel-icon-size) * 0.7);
    color: var(--theme-content-color);
    background-color: var(--theme-popup-color);
    border-radius: 50%;
    box-shadow: 0 0 0 1px var(--theme-trans-color);
    pointer-events: none;

    svg {
      width: 60%;
      height: 60%;
    }
  }
</style>
