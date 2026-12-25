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
  import IconMembers from '@hcengineering/contact-resources/src/components/icons/Members.svelte'
  import { eventToHTMLElement, ModernButton, showPopup } from '@hcengineering/ui'

  import { canModerateGuests, guestRequests, roomGuests } from '../../../guests'
  import love from '../../../plugin'
  import GuestsPopup from './GuestsPopup.svelte'

  $: waiting = $guestRequests.length
  $: visible = $canModerateGuests && (waiting > 0 || $roomGuests.length > 0)

  function open (e: MouseEvent): void {
    showPopup(GuestsPopup, {}, eventToHTMLElement(e))
  }
</script>

{#if visible}
  <div class="guests-button">
    <ModernButton
      icon={IconMembers}
      tooltip={{ label: love.string.WaitingRoom, direction: 'top' }}
      kind={'secondary'}
      size={'large'}
      on:click={open}
    />
    {#if waiting > 0}
      <div class="counter">{waiting}</div>
    {/if}
  </div>
{/if}

<style lang="scss">
  .guests-button {
    position: relative;
  }
  .counter {
    position: absolute;
    top: -0.375rem;
    right: -0.375rem;
    padding: 0 0.25rem;
    min-width: 1.125rem;
    height: 1.125rem;
    line-height: 1.125rem;
    font-weight: 500;
    font-size: 0.6875rem;
    text-align: center;
    color: var(--primary-button-color);
    background-color: var(--primary-button-default);
    border-radius: 0.5625rem;
    pointer-events: none;
  }
</style>
