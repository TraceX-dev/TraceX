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
  import { EditBox, ModernButton } from '@hcengineering/ui'
  import { Room, isOffice, type ParticipantInfo } from '@hcengineering/love'
  import { AccountRole, getCurrentAccount, hasAccountRole, Ref } from '@hcengineering/core'
  import { createEventDispatcher, onMount } from 'svelte'
  import { getMetadata, IntlString } from '@hcengineering/platform'
  import presentation, { getClient } from '@hcengineering/presentation'

  import love from '../plugin'
  import { getRoomName } from '../utils'
  import { infos, myOffice, currentRoom, meetings, myConnectingSessionId } from '../stores'
  import { lkSessionConnected } from '../liveKitClient'
  import { canStartCalls } from '../invites'
  import { createMeeting, joinMeeting } from '../meetings'
  import { get } from 'svelte/store'
  import ParticipantsPreview from './ParticipantsPreview.svelte'

  export let object: Room

  const dispatch = createEventDispatcher()

  let roomName: string
  $: void getRoomName(object).then((name) => {
    roomName = name
  })

  let connecting = false

  // Offices are named after their owner; shared rooms are renamed by maintainers, as in the old floor plan editor
  $: canRename = !isOffice(object) && hasAccountRole(getCurrentAccount(), AccountRole.Maintainer)

  async function rename (): Promise<void> {
    const name = roomName.trim()
    if (name === '' || name === object.name) return
    await getClient().update(object, { name })
  }

  onMount(() => {
    dispatch('open', { ignoreKeys: ['name', 'floor'] })
  })

  async function connect (): Promise<void> {
    const mm = get(meetings).find((it) => it.attachedTo === object._id)
    if (mm !== undefined) {
      await joinMeeting(mm)
    } else {
      await createMeeting(object)
    }
  }

  let connectLabel: IntlString | undefined

  async function updateConnecting (object: Room, infos: ParticipantInfo[], isLocalConnecting: boolean): Promise<void> {
    connecting = isLocalConnecting || ($currentRoom?._id === object._id && !$lkSessionConnected)

    let _connectLabel: IntlString = infos.some(({ room }) => room === object._id)
      ? love.string.JoinMeeting
      : love.string.StartMeeting

    if (infos.some(({ room }) => room === object._id) && !connecting) {
      _connectLabel = love.string.JoinMeeting
    } else if (!connecting) {
      _connectLabel = love.string.StartMeeting
    }
    connectLabel = _connectLabel
  }

  // Check if pending join is for THIS session (same browser tab)
  $: currentSessionId = getMetadata(presentation.metadata.SessionId)
  $: hasPendingJoinInThisSession = $myConnectingSessionId !== null && $myConnectingSessionId === currentSessionId

  $: void updateConnecting(object, $infos, hasPendingJoinInThisSession)

  function showConnectionButton (
    object: Room,
    connecting: boolean,
    isConnected: boolean,
    info: ParticipantInfo[],
    myOffice?: Room,
    currentRoom?: Room
  ): boolean {
    // Guests do not knock at personal offices and do not start meetings in empty rooms
    if (!canStartCalls() && (isOffice(object) || !info.some((p) => p.room === object._id))) return false
    if (isOffice(object)) {
      // Do not show connect button in own office
      if (object._id === myOffice?._id) return false
      // Do not show connect for empty office
      if (object.person === null) return false

      const owner = object.person
      const ownerInfo = info.find((p) => p.person === owner)
      // Do not show connect if owner is not in the office
      if (ownerInfo?.room !== object._id) return false
    }

    // Show during connecting with spinner
    if (connecting) return true
    // Do not show connect button if we are already connected to the room
    if (isConnected && currentRoom?._id === object._id) return false

    return true
  }
  function getInfo (room: Ref<Room>, info: ParticipantInfo[]): ParticipantInfo[] {
    return info.filter((p) => p.room === room)
  }

  $: roomInfos = getInfo(object._id, $infos)
</script>

<div class="flex flex-col">
  <div class="flex flex-row">
    <div class="flex flex-grow space-between gap-2 mb-4">
      <div class="name">
        <EditBox
          disabled={!canRename}
          placeholder={love.string.Room}
          bind:value={roomName}
          on:change={rename}
          focusIndex={1}
        />
      </div>

      {#if showConnectionButton(object, connecting, $lkSessionConnected, $infos, $myOffice, $currentRoom) && connectLabel != null}
        <ModernButton label={connectLabel} size="large" kind={'primary'} on:click={connect} loading={connecting} />
      {/if}
    </div>
  </div>
  {#if object != null && roomInfos.length > 0}
    <div class="room-preview">
      <ParticipantsPreview info={roomInfos} />
    </div>
  {/if}
</div>

<style lang="scss">
  .name {
    font-weight: 500;
    font-size: 1.25rem;
    color: var(--theme-caption-color);
    width: 100%;
  }

  .room-preview {
    display: flex;
    gap: 1rem;
    flex-wrap: wrap;
  }
</style>
