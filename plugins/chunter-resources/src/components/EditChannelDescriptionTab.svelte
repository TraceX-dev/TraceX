<!--
//
// Copyright © 2022 Hardcore Engineering Inc.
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
  import { Channel, ChunterSpace } from '@hcengineering/chunter'
  import { getCurrentAccount } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Button, EditBox, Label } from '@hcengineering/ui'
  import view, { type IconProps } from '@hcengineering/view'
  import { confirmLeaveSpace, getRemoveMembersUpdate, permissions } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'
  import chunter from '../plugin'
  import { updateChannelIcon } from '../utils'
  import ChannelIconEditor from './ChannelIconEditor.svelte'
  import EditChannelDescriptionAttachments from './EditChannelDescriptionAttachments.svelte'

  export let channel: ChunterSpace

  const client = getClient()
  const dispatch = createEventDispatcher()

  // Topic and description are settings of the channel: the server rejects their change by other members.
  $: readonly = !$permissions.canEditSpace(channel)

  function isCommonChannel (channel?: ChunterSpace): channel is Channel {
    return channel?._class === chunter.class.Channel
  }

  function onTopicChange (ev: Event) {
    if (readonly || !isCommonChannel(channel)) {
      return
    }
    const newTopic = (ev.target as HTMLInputElement).value
    client.update(channel, { topic: newTopic })
  }

  function onDescriptionChange (ev: Event) {
    if (readonly || channel == null) {
      return
    }
    const newDescription = (ev.target as HTMLInputElement).value
    client.update(channel, { description: newDescription })
  }

  async function onIconChange (ev: CustomEvent<IconProps>): Promise<void> {
    if (readonly || !isCommonChannel(channel)) {
      return
    }
    await updateChannelIcon(client, channel, ev.detail)
  }

  async function leaveChannel (): Promise<void> {
    if (!(await confirmLeaveSpace(channel))) return
    await client.update(channel, getRemoveMembersUpdate(channel, [getCurrentAccount().uuid]))
    dispatch('close')
  }
</script>

{#if channel}
  <div class="flex-col flex-gap-3">
    {#if isCommonChannel(channel)}
      <div class="flex-row-center flex-gap-2">
        <Label label={view.string.Icon} />
        <ChannelIconEditor
          icon={channel.icon}
          color={channel.color}
          isPrivate={channel.private}
          {readonly}
          on:change={onIconChange}
        />
      </div>
      <EditBox
        label={chunter.string.Topic}
        bind:value={channel.topic}
        placeholder={chunter.string.Topic}
        disabled={readonly}
        autoFocus={!readonly}
        on:change={onTopicChange}
      />
      <EditBox
        label={chunter.string.ChannelDescription}
        bind:value={channel.description}
        placeholder={chunter.string.ChannelDescription}
        disabled={readonly}
        on:change={onDescriptionChange}
      />
      <Button
        label={chunter.string.LeaveChannel}
        justify={'left'}
        size={'x-large'}
        on:click={() => {
          leaveChannel()
        }}
      />
    {/if}
    <EditChannelDescriptionAttachments {channel} />
  </div>
{/if}
