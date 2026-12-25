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
  import contact, { getCurrentEmployee } from '@hcengineering/contact'
  import { CombineAvatars } from '@hcengineering/contact-resources'
  import { getClient } from '@hcengineering/presentation'
  import { Icon, Label, ModernButton } from '@hcengineering/ui'
  import { openDoc } from '@hcengineering/view-resources'

  import { isOffice } from '@hcengineering/love'

  import { canStartCalls } from '../../invites'
  import { joinMeeting, leaveMeeting } from '../../meetings'
  import { getDurationMinutes, getLiveMeetingAction, getLiveRoomName, type LiveMeeting } from '../../office'
  import love from '../../plugin'

  export let live: LiveMeeting
  export let now: number

  const me = getCurrentEmployee()

  const canKnock = canStartCalls()

  let busy = false

  // Guests enter a meeting in somebody's personal office by an invite only
  $: inviteOnly = !canKnock && live.room !== undefined && isOffice(live.room) && live.room.person !== me
  $: action = getLiveMeetingAction(live, me)
  $: persons = live.participants.map((it) => it.person)
  $: roomName = getLiveRoomName(live)
  $: minutes = getDurationMinutes(live.startedAt, now)

  async function open (): Promise<void> {
    await openDoc(getClient().getHierarchy(), live.meeting)
  }

  async function join (): Promise<void> {
    busy = true
    try {
      await joinMeeting(live.meeting)
    } finally {
      busy = false
    }
  }
</script>

<div class="card flex-col flex-gap-2" class:mine={live.mine}>
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class="flex-row-center flex-gap-2 cursor-pointer" on:click={open}>
    <Icon icon={love.icon.Cam} size={'small'} />
    <span class="title overflow-label">{live.meeting.title}</span>
    {#if roomName !== undefined}
      <span class="room overflow-label">{roomName}</span>
    {/if}
  </div>
  <div class="footer">
    <div class="flex-row-center flex-gap-2 min-w-0">
      <CombineAvatars _class={contact.class.Person} items={persons} size={'small'} limit={5} />
      {#if live.participants.length >= 2}
        <span class="duration"><Label label={love.string.DurationMinutes} params={{ count: minutes }} /></span>
      {/if}
    </div>
    <div class="actions">
      {#if action === 'return'}
        <ModernButton label={love.string.ReturnToMeeting} size={'small'} on:click={open} />
        <ModernButton
          label={love.string.LeaveRoom}
          kind={'negative'}
          size={'small'}
          on:click={() => {
            void leaveMeeting()
          }}
        />
      {:else if action === 'dnd'}
        <span class="duration"><Label label={love.string.DND} /></span>
      {:else if inviteOnly}
        <!-- No action -->
      {:else if action === 'knock'}
        <ModernButton label={love.string.KnockAction} size={'small'} loading={busy} on:click={join} />
      {:else}
        <ModernButton label={love.string.Join} kind={'primary'} size={'small'} loading={busy} on:click={join} />
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  .card {
    padding: var(--spacing-1_5) var(--spacing-2);
    min-width: 0;
    border: 1px solid var(--theme-divider-color);
    border-radius: var(--medium-BorderRadius);
    background-color: var(--theme-panel-color);

    &.mine {
      border-color: var(--primary-button-default);
    }
  }
  .title {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .room {
    color: var(--theme-dark-color);
  }
  // The buttons move to their own line when they do not fit next to the participants
  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-1);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--spacing-1);
    max-width: 100%;
    margin-left: auto;
  }
  .duration {
    white-space: nowrap;
    color: var(--theme-dark-color);
  }
</style>
