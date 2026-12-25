<!--
//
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
//
-->
<script lang="ts">
  import { Avatar } from '@hcengineering/contact-resources'
  import { MessageBox } from '@hcengineering/presentation'
  import {
    ButtonIcon,
    eventToHTMLElement,
    IconMoreH,
    Label,
    ModernButton,
    Scroller,
    SelectPopup,
    type SelectPopupValueType,
    showPopup,
    ticker1
  } from '@hcengineering/ui'
  import { getGuestIdentity } from '@hcengineering/love'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'

  import { formatWaitingTime, getGuestAvatarName, type RoomGuest } from '../../../guest-list'
  import {
    admitAllGuests,
    canModerateGuests,
    guestRequests,
    guestsPopupOpen,
    muteGuest,
    removeGuest,
    roomGuests,
    showGuestInvites
  } from '../../../guests'
  import love from '../../../plugin'
  import { currentMeetingMinutes } from '../../../stores'
  import { lk } from '../../../utils'
  import GuestBadge from './GuestBadge.svelte'
  import GuestDecisionButtons from './GuestDecisionButtons.svelte'

  const dispatch = createEventDispatcher<{ close: undefined }>()

  let admitting = false

  $: if (!$canModerateGuests) dispatch('close')

  onMount(() => {
    $guestsPopupOpen = true
  })

  onDestroy(() => {
    $guestsPopupOpen = false
  })

  function invite (): void {
    const meeting = $currentMeetingMinutes
    if (meeting === undefined) return
    dispatch('close')
    showGuestInvites(meeting)
  }

  async function admitAll (): Promise<void> {
    const meeting = $currentMeetingMinutes?._id
    if (meeting === undefined) return
    admitting = true
    await admitAllGuests(meeting)
    admitting = false
  }

  function showGuestMenu (e: MouseEvent, guest: RoomGuest): void {
    const meeting = $currentMeetingMinutes?._id
    if (meeting === undefined) return

    const participant = lk.remoteParticipants.get(getGuestIdentity(guest._id))
    const value: SelectPopupValueType[] = []
    if (participant?.isMicrophoneEnabled === true) {
      value.push({ id: 'microphone', icon: love.icon.MicDisabled, label: love.string.TurnOffGuestMicrophone })
    }
    if (participant?.isCameraEnabled === true) {
      value.push({ id: 'camera', icon: love.icon.CamDisabled, label: love.string.TurnOffGuestCamera })
    }
    value.push({ id: 'remove', icon: love.icon.Kick, label: love.string.RemoveGuest })

    showPopup(SelectPopup, { value }, eventToHTMLElement(e), (result) => {
      if (result === 'microphone' || result === 'camera') {
        void muteGuest(meeting, guest._id, result)
      } else if (result === 'remove') {
        showPopup(MessageBox, {
          label: love.string.RemoveGuest,
          message: love.string.RemoveGuestConfirm,
          params: { name: guest.name },
          okLabel: love.string.RemoveGuest,
          dangerous: true,
          action: async () => {
            await removeGuest(meeting, guest._id)
          }
        })
      }
    })
  }
</script>

<div class="antiPopup guests-popup">
  <div class="header">
    <div class="flex-row-center flex-gap-2 min-w-0">
      <span class="overflow-label"><Label label={love.string.WaitingRoom} /></span>
      {#if $guestRequests.length > 0}
        <span class="counter">{$guestRequests.length}</span>
      {/if}
    </div>
    {#if $guestRequests.length > 1}
      <ModernButton
        label={love.string.AdmitAllGuests}
        kind={'tertiary'}
        size={'small'}
        disabled={admitting}
        on:click={admitAll}
      />
    {/if}
  </div>
  <Scroller padding={'0 1rem'}>
    {#each $guestRequests as guest (guest._id)}
      <div class="request">
        <div class="guest">
          <Avatar name={getGuestAvatarName(guest.name)} size={'small'} />
          <div class="flex-col min-w-0">
            <div class="flex-row-center flex-gap-2 min-w-0">
              <span class="overflow-label caption-color">{guest.name}</span>
              <GuestBadge />
            </div>
            <span class="details">
              <Label
                label={love.string.GuestWaitingFor}
                params={{ time: formatWaitingTime(guest.requestedOn, $ticker1) }}
              />
            </span>
          </div>
        </div>
        <GuestDecisionButtons {guest} />
      </div>
    {:else}
      <div class="details empty"><Label label={love.string.NoWaitingGuests} /></div>
    {/each}

    {#if $roomGuests.length > 0}
      <div class="section">
        <Label label={love.string.ExternalParticipants} params={{ count: $roomGuests.length }} />
      </div>
      {#each $roomGuests as guest (guest._id)}
        <div class="guest inside">
          <Avatar name={getGuestAvatarName(guest.name)} size={'small'} />
          <span class="overflow-label flex-grow caption-color">{guest.name}</span>
          <ButtonIcon
            icon={IconMoreH}
            kind={'tertiary'}
            size={'small'}
            tooltip={{ label: love.string.MoreOptions }}
            on:click={(e) => {
              showGuestMenu(e, guest)
            }}
          />
        </div>
      {/each}
    {/if}
  </Scroller>
  {#if $currentMeetingMinutes !== undefined}
    <div class="footer">
      <ModernButton
        icon={love.icon.Invite}
        label={love.string.InviteExternalParticipants}
        kind={'secondary'}
        size={'medium'}
        on:click={invite}
      />
    </div>
  {/if}
</div>

<style lang="scss">
  .guests-popup {
    display: flex;
    flex-direction: column;
    padding: 1rem 0 0;
    width: 22rem;
    max-height: 30rem;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
    padding: 0 1rem 0.5rem;
    min-height: 2rem;
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .counter {
    flex-shrink: 0;
    padding: 0 0.375rem;
    font-size: 0.6875rem;
    line-height: 1.125rem;
    color: var(--primary-button-color);
    background-color: var(--primary-button-default);
    border-radius: 0.5625rem;
  }
  .footer {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    margin-top: 0.5rem;
    padding: 0.75rem 1rem;
    border-top: 1px solid var(--theme-divider-color);
  }
  .request {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
    padding: 0.75rem;
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
  }
  .guest {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;

    &.inside {
      padding: 0.25rem 0;
    }
  }
  .details {
    font-size: 0.75rem;
    color: var(--theme-dark-color);

    &.empty {
      padding-bottom: 0.5rem;
    }
  }
  .section {
    margin-top: 0.5rem;
    padding: 0.75rem 0 0.25rem;
    font-weight: 500;
    color: var(--theme-caption-color);
    border-top: 1px solid var(--theme-divider-color);
  }
</style>
