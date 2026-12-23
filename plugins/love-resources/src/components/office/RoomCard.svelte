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
  import { AccountRole, getCurrentAccount, hasAccountRole } from '@hcengineering/core'
  import { MeetingStatus, RoomAccess, RoomType, type ParticipantInfo, type Room } from '@hcengineering/love'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import {
    ButtonIcon,
    eventToHTMLElement,
    Icon,
    IconChevronRight,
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
  import { canStartCalls } from '../../invites'
  import { createMeeting, joinMeeting } from '../../meetings'
  import { getNextScheduled, getRoomAction, isMeetingVisible } from '../../office'
  import love from '../../plugin'
  import { meetings, myInfo } from '../../stores'

  export let room: Room
  export let participants: ParticipantInfo[]
  export let now: number

  const client = getClient()
  const canManage = hasAccountRole(getCurrentAccount(), AccountRole.Maintainer)
  // Guests join a meeting that is going on, they do not start one in an empty room
  const canStart = canStartCalls()

  let busy = false

  $: meeting = $meetings.find((it) => it.attachedTo === room._id && it.status === MeetingStatus.Active)
  $: scheduled = getNextScheduled($meetings, room._id, now)
  $: people = participants.length
  // My presence stays on the server for a moment after I leave; the local connection decides whether I am here
  $: mine = $lkSessionConnected && $myInfo !== undefined && participants.some((it) => it._id === $myInfo?._id)
  $: locked = room.access === RoomAccess.DND
  $: action = getRoomAction(locked, people, mine)
  $: names = participants.map((it) => it.name).join(', ')
  // Participants, duration and Leave are in Live now; the card only tells that the room is taken
  $: listed =
    meeting !== undefined &&
    participants.some((it) => it.kind !== 'agent') &&
    isMeetingVisible(meeting, room, undefined)
  $: showAction = people > 0 && !mine
  $: hasActions = canManage || showAction || action === 'none' || (action === 'start' && canStart)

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
<div
  class="card flex-row-center flex-gap-2"
  class:occupied={showAction}
  tabindex="0"
  on:click={activate}
  on:keydown={onKey}
>
  <div class="type flex-center flex-no-shrink">
    <Icon icon={room.type === RoomType.Audio ? love.icon.Mic : love.icon.Cam} size={'small'} />
  </div>
  <div class="info flex-col flex-grow min-w-0">
    <div class="flex-row-center flex-gap-1 min-w-0">
      <span class="title overflow-label">{room.name}</span>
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
      </div>
    </div>
    <div class="flex-row-center min-w-0 caption">
      {#if people > 0}
        <span class="overflow-label live" use:tooltip={{ label: getEmbeddedLabel(names) }}>
          {#if mine}
            <Label label={love.string.YouAreHere} />
          {:else if listed}
            <Label label={love.string.RoomLiveNow} />
          {:else}
            <Label label={love.string.InCallCount} params={{ count: people }} />
          {/if}
        </span>
      {:else}
        <span class="overflow-label">
          {#if scheduled !== undefined}
            <Label
              label={love.string.ScheduledAt}
              params={{ title: scheduled.title, time: formatTime(scheduled.meetingScheduledDate) }}
            />
          {:else}
            <Label label={love.string.Empty} />
          {/if}
        </span>
      {/if}
    </div>
  </div>
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <div class="action flex-row-center flex-gap-1 flex-no-shrink" class:shown={showAction} on:click|stopPropagation>
    {#if action === 'none'}
      <span class="content-dark-color"><Label label={love.string.NotAvailable} /></span>
    {:else if action === 'join' || (action === 'start' && canStart)}
      <ModernButton
        label={action === 'join' ? love.string.Join : love.string.Start}
        kind={action === 'join' ? 'primary' : 'secondary'}
        size={'small'}
        loading={busy}
        on:click={enter}
      />
    {/if}
    {#if canManage}
      <ButtonIcon icon={IconMoreH} kind={'tertiary'} size={'extra-small'} on:click={showMenu} />
    {/if}
  </div>
  <div class="chevron flex-no-shrink content-dark-color" class:hidden={showAction} class:keep={!hasActions}>
    <Icon icon={IconChevronRight} size={'small'} />
  </div>
</div>

<style lang="scss">
  .card {
    padding: var(--spacing-1_5) var(--spacing-2);
    min-width: 0;
    min-height: 4rem;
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
  // Join is always visible while other people are in the room: it moves to its own line when the name has no space left.
  // Other cards keep one line, otherwise the card would change its height on hover
  .occupied {
    flex-wrap: wrap;

    .info {
      flex: 1 1 9rem;
    }
    .action {
      margin-left: auto;
    }
  }
  .type {
    width: 2.25rem;
    height: 2.25rem;
    border-radius: var(--small-BorderRadius);
    background-color: var(--theme-button-hovered);
    color: var(--theme-content-color);
  }
  .title {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .caption {
    min-height: 1.5rem;
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
  .live {
    color: var(--theme-state-positive-color);
  }
  // An empty room and the room I am in show a chevron: a click opens the room. Actions replace the chevron on hover
  // or keyboard focus; a room with other people always shows them
  .action:not(.shown) {
    display: none;
  }
  .chevron.hidden {
    display: none;
  }
  .card:hover,
  .card:focus-within {
    .action {
      display: flex;
    }
    .chevron:not(.keep) {
      display: none;
    }
  }
</style>
