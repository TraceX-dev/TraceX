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
  import { Ref } from '@hcengineering/core'
  import { Room } from '@hcengineering/love'
  import { Button, CheckBox, Label } from '@hcengineering/ui'
  import { Writable } from 'svelte/store'
  import { getDefaultMeetingRoom, isMeetingRoomMissing, type MeetingDataState } from '../meetingData'
  import love from '../plugin'
  import RoomSelector from './RoomSelector.svelte'
  import { myOffice } from '../stores'

  export let state: Writable<MeetingDataState>
  // The dialog is opened to schedule a meeting (from the Office): the event is always a meeting, only the room is chosen
  export let meeting: boolean = false

  let isMeeting = false

  function changeRoom (val: Ref<Room>): void {
    $state.room = val
  }

  // The checkbox and the label both go through here
  function setIsMeeting (val: boolean): void {
    isMeeting = val
    $state.isMeeting = val
  }

  if (meeting) {
    setIsMeeting(true)
  }

  // A meeting gets the office as its default room; the office may load after the checkbox was turned on
  $: applyDefaultRoom(getDefaultMeetingRoom($state, $myOffice?._id))

  function applyDefaultRoom (room: Ref<Room> | undefined): void {
    if (room !== undefined) {
      $state.room = room
    }
  }

  // A meeting without a room cannot be created, so the event must not be saved as a plain event instead
  let invalid = false
  $: updateInvalid(isMeetingRoomMissing($state))

  function updateInvalid (val: boolean): void {
    invalid = val
    if (($state.invalid === true) !== val) {
      $state.invalid = val
    }
  }
</script>

{#if !meeting}
  <div class="flex-row-center gap-1-5 mt-1">
    <CheckBox
      checked={isMeeting}
      kind="primary"
      on:value={(ev) => {
        setIsMeeting(ev.detail)
      }}
    />
    <Button
      label={love.string.CreateMeeting}
      kind="ghost"
      padding="0 .5rem"
      justify="left"
      flex="1"
      on:click={() => {
        setIsMeeting(!isMeeting)
      }}
    />
  </div>
{/if}
{#if isMeeting}
  <RoomSelector
    value={$state.room ?? undefined}
    on:change={(ev) => {
      changeRoom(ev.detail)
    }}
  />
  {#if invalid}
    <div class="room-hint"><Label label={love.string.SelectRoomForMeeting} /></div>
  {/if}
{/if}

<style lang="scss">
  .room-hint {
    margin-top: 0.25rem;
    padding-left: 1.75rem;
    font-size: 0.75rem;
    color: var(--theme-error-color);
  }
</style>
