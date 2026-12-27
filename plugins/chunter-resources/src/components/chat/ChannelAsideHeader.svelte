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
  import { Channel } from '@hcengineering/chunter'
  import { getClient } from '@hcengineering/presentation'
  import { ModernEditbox } from '@hcengineering/ui'
  import { type IconProps } from '@hcengineering/view'

  import chunter from '../../plugin'
  import { updateChannelIcon } from '../../utils'
  import ChannelIconEditor from '../ChannelIconEditor.svelte'

  export let channel: Channel
  export let readonly: boolean = false

  const client = getClient()

  let input: HTMLInputElement | undefined
  let name = channel.name
  // Follows the stored name only when it changes: other updates of the channel must not overwrite the typed text.
  let storedName = channel.name
  $: if (channel.name !== storedName) {
    storedName = channel.name
    name = channel.name
  }

  async function saveName (): Promise<void> {
    const value = name.trim()
    if (readonly || value.length === 0 || value === channel.name) {
      name = channel.name
      return
    }
    try {
      await client.update(channel, { name: value })
    } catch (err) {
      name = channel.name
      throw err
    }
  }

  function onKeyDown (ev: KeyboardEvent): void {
    if (ev.key === 'Enter') {
      ev.preventDefault()
      input?.blur()
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      name = channel.name
      input?.blur()
    }
  }

  async function changeIcon (ev: CustomEvent<IconProps>): Promise<void> {
    if (readonly) return
    await updateChannelIcon(client, channel, ev.detail)
  }
</script>

<div class="aside-header">
  <ChannelIconEditor
    icon={channel.icon}
    color={channel.color}
    isPrivate={channel.private}
    {readonly}
    size={'large'}
    popupSide={'left'}
    on:change={changeIcon}
  />
  <div class="flex-grow min-w-0" data-id="channel-aside-name">
    <ModernEditbox
      bind:element={input}
      bind:value={name}
      label={chunter.string.ChannelName}
      kind="transparent"
      size="large"
      width="100%"
      disabled={readonly}
      on:keydown={onKeyDown}
      on:blur={saveName}
    />
  </div>
</div>

<style lang="scss">
  .aside-header {
    display: flex;
    align-items: center;
    gap: var(--spacing-1);
    padding: var(--spacing-2) var(--spacing-4) var(--spacing-1);
  }
</style>
