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
  import { AccountRole, getCurrentAccount, hasAccountRole, type Ref } from '@hcengineering/core'
  import { type ParticipantInfo, type Room } from '@hcengineering/love'
  import { IconAdd, Label, ModernButton, showPopup } from '@hcengineering/ui'

  import { getSharedRooms } from '../../office'
  import love from '../../plugin'
  import { infos, rooms } from '../../stores'
  import AddRoomPopup from '../AddRoomPopup.svelte'
  import RoomCard from './RoomCard.svelte'

  export let now: number

  const canCreate = hasAccountRole(getCurrentAccount(), AccountRole.Maintainer)

  $: shared = getSharedRooms($rooms)

  function getParticipants (room: Ref<Room>, infos: ParticipantInfo[]): ParticipantInfo[] {
    return infos.filter((it) => it.room === room)
  }

  function addRoom (): void {
    showPopup(AddRoomPopup, {}, 'top')
  }
</script>

<div class="flex-col flex-gap-2">
  <div class="flex-between min-h-8">
    <span class="fs-title"><Label label={love.string.Rooms} /></span>
    {#if canCreate}
      <ModernButton icon={IconAdd} label={love.string.NewRoom} size={'small'} on:click={addRoom} />
    {/if}
  </div>
  <div class="cards">
    {#each shared as room (room._id)}
      <RoomCard {room} participants={getParticipants(room._id, $infos)} {now} />
    {/each}
  </div>
</div>

<style lang="scss">
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(18.75rem, 100%), 1fr));
    gap: var(--spacing-1_5);
  }
</style>
