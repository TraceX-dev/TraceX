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
  import contact from '@hcengineering/contact'
  import { CombineAvatars } from '@hcengineering/contact-resources'
  import { AccountRole, getCurrentAccount, hasAccountRole } from '@hcengineering/core'
  import { MeetingStatus, RoomAccess, RoomType, type ParticipantInfo, type Room } from '@hcengineering/love'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import {
    ButtonIcon,
    eventToHTMLElement,
    Icon,
    IconDelete,
    IconMoreH,
    IconSettings,
    Label,
    ModernButton,
    SelectPopup,
    showPopup,
    tooltip,
    type SelectPopupValueType
  } from '@hcengineering/ui'
  import { openDoc } from '@hcengineering/view-resources'

  import { lkSessionConnected } from '../../liveKitClient'
  import { createMeeting, joinMeeting, leaveMeeting } from '../../meetings'
  import { getDurationMinutes, getNextScheduled, getRoomAction } from '../../office'
  import love from '../../plugin'
  import { meetings, myInfo } from '../../stores'

  export let room: Room
  export let participants: ParticipantInfo[]
  export let now: number

  const client = getClient()
  const canManage = hasAccountRole(getCurrentAccount(), AccountRole.Maintainer)

  let busy = false

  $: meeting = $meetings.find((it) => it.attachedTo === room._id && it.status === MeetingStatus.Active)
  $: scheduled = getNextScheduled($meetings, room._id, now)
  $: people = participants.length
  // My presence stays on the server for a moment after I leave; the local connection decides whether I am here
  $: mine = $lkSessionConnected && $myInfo !== undefined && participants.some((it) => it._id === $myInfo?._id)
  $: locked = room.access === RoomAccess.DND
  $: action = getRoomAction(locked, people, mine)
  $: persons = participants.map((it) => it.person)
  $: names = participants.map((it) => it.name).join(', ')
  $: startedAt = meeting?.meetingScheduledDate ?? meeting?.createdOn

  function formatTime (date: number | undefined): string {
    if (date === undefined) return ''
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  async function enter (): Promise<void> {
    if (busy) return
    busy = true
    try {
      if (meeting !== undefined) {
        await joinMeeting(meeting)
      } else if (scheduled !== undefined) {
        await joinMeeting(scheduled)
      } else {
        await createMeeting(room)
      }
    } finally {
      busy = false
    }
  }

  // A click on the card opens the room (or its live meeting) without entering it; the button enters
  async function activate (): Promise<void> {
    await openDoc(client.getHierarchy(), meeting ?? room)
  }

  function onKey (e: KeyboardEvent): void {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    void activate()
  }

  function showMenu (e: MouseEvent): void {
    const value: SelectPopupValueType[] = [{ id: 'settings', icon: IconSettings, label: love.string.Settings }]
    // As in the old floor plan editor, only an empty room can be deleted
    if (people === 0) value.push({ id: 'delete', icon: IconDelete, label: love.string.DeleteRoom })
    showPopup(SelectPopup, { value }, eventToHTMLElement(e), (result) => {
      if (result === 'settings') {
        void openDoc(client.getHierarchy(), room)
      } else if (result === 'delete') {
        showPopup(MessageBox, {
          label: love.string.DeleteRoom,
          message: love.string.DeleteRoomConfirm,
          params: { name: room.name },
          okLabel: love.string.DeleteRoom,
          dangerous: true,
          action: async () => {
            await client.remove(room)
          }
        })
      }
    })
  }
</script>

<!-- svelte-ignore a11y-no-noninteractive-tabindex -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="card flex-col" tabindex="0" on:click={activate} on:keydown={onKey}>
  <div class="flex-row-center flex-gap-2">
    <Icon icon={room.type === RoomType.Audio ? love.icon.Mic : love.icon.Cam} size={'small'} />
    <span class="title overflow-label flex-grow">{room.name}</span>
    <div class="flex-row-center flex-gap-1 flex-no-shrink content-dark-color">
      {#if locked}
        <span use:tooltip={{ label: love.string.DND }}><Icon icon={love.icon.DND} size={'small'} /></span>
      {/if}
      {#if room.startWithTranscription}
        <span use:tooltip={{ label: love.string.StartWithTranscription }}>
          <Icon icon={love.icon.MeetingMinutes} size={'small'} />
        </span>
      {/if}
      {#if room.startWithRecording}
        <span use:tooltip={{ label: love.string.StartWithRecording }}>
          <Icon icon={love.icon.Record} size={'small'} />
        </span>
      {/if}
      {#if canManage}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <div on:click|stopPropagation>
          <ButtonIcon icon={IconMoreH} kind={'tertiary'} size={'extra-small'} on:click={showMenu} />
        </div>
      {/if}
    </div>
  </div>
  <div class="flex-between flex-gap-2 footer">
    <div class="flex-row-center flex-gap-2 min-w-0 caption">
      {#if people > 0}
        <span class="flex-no-shrink" use:tooltip={{ label: getEmbeddedLabel(names) }}>
          <CombineAvatars _class={contact.class.Person} items={persons} size={'x-small'} limit={3} />
        </span>
      {/if}
      <span class="overflow-label" class:live={people > 0}>
        {#if mine}
          <Label label={love.string.YouAreHere} />{#if people === 1}&nbsp;· <Label label={love.string.Alone} />{/if}
        {:else if people === 0}
          {#if scheduled !== undefined}
            <Label
              label={love.string.ScheduledAt}
              params={{ title: scheduled.title, time: formatTime(scheduled.meetingScheduledDate) }}
            />
          {:else}
            <Label label={love.string.Empty} />
          {/if}
        {:else if people === 1}
          <Label label={love.string.Alone} />
        {:else}
          <Label label={love.string.InCallCount} params={{ count: people }} />
          {#if startedAt !== undefined}
            · <Label label={love.string.DurationMinutes} params={{ count: getDurationMinutes(startedAt, now) }} />
          {/if}
        {/if}
      </span>
    </div>
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <div class="action flex-no-shrink" class:shown={people > 0} on:click|stopPropagation>
      {#if action === 'none'}
        <span class="content-dark-color"><Label label={love.string.NotAvailable} /></span>
      {:else if action === 'leave'}
        <ModernButton
          label={love.string.LeaveRoom}
          kind={'negative'}
          size={'small'}
          on:click={() => {
            void leaveMeeting()
          }}
        />
      {:else}
        <ModernButton
          label={action === 'join' ? love.string.Join : love.string.StartMeeting}
          kind={action === 'join' ? 'primary' : 'secondary'}
          size={'small'}
          loading={busy}
          on:click={enter}
        />
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  .card {
    justify-content: space-between;
    gap: var(--spacing-1);
    padding: var(--spacing-1_5) var(--spacing-2);
    min-width: 0;
    min-height: 4.75rem;
    border: 1px solid var(--theme-divider-color);
    border-radius: var(--medium-BorderRadius);
    background-color: var(--theme-panel-color);
    outline: none;

    cursor: pointer;
    &:hover {
      border-color: var(--theme-button-border);
    }
    &:focus-visible {
      box-shadow: 0 0 0 2px var(--primary-button-default);
    }
  }
  .title {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .footer {
    min-height: 2rem;
  }
  .caption {
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
  .live {
    color: var(--theme-state-positive-color);
  }
  // The action of an empty room is shown on hover or keyboard focus
  .action:not(.shown) {
    visibility: hidden;
  }
  .card:hover .action,
  .card:focus-within .action {
    visibility: visible;
  }
</style>
