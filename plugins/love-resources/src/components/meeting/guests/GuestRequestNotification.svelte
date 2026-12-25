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
  import {
    getEventPopupPositionElement,
    Label,
    ModernButton,
    type Notification,
    NotificationToast,
    showPopup
  } from '@hcengineering/ui'

  import { canModerateGuests, guestRequests } from '../../../guests'
  import love from '../../../plugin'
  import GuestBadge from './GuestBadge.svelte'
  import GuestDecisionButtons from './GuestDecisionButtons.svelte'
  import GuestsPopup from './GuestsPopup.svelte'

  export let onRemove: () => void
  export let notification: Notification

  $: requests = $guestRequests
  $: if (requests.length === 0 || !$canModerateGuests) onRemove()

  function openWaitingRoom (e: MouseEvent): void {
    showPopup(GuestsPopup, {}, getEventPopupPositionElement(e))
    onRemove()
  }
</script>

<NotificationToast title={notification.title} severity={notification.severity} onClose={onRemove}>
  <svelte:fragment slot="content">
    {#if requests.length === 1}
      <div class="flex-row-center flex-gap-2">
        <GuestBadge />
        <span><Label label={love.string.GuestAsksToJoin} params={{ name: requests[0].name }} /></span>
      </div>
    {:else}
      <Label label={love.string.GuestsAreWaiting} params={{ count: requests.length }} />
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="buttons">
    <div />
    {#if requests.length === 1}
      {#key requests[0]._id}
        <GuestDecisionButtons guest={requests[0]} />
      {/key}
    {:else}
      <ModernButton label={love.string.OpenWaitingRoom} kind={'primary'} size={'small'} on:click={openWaitingRoom} />
    {/if}
  </svelte:fragment>
</NotificationToast>
