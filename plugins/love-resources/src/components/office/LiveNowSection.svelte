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
  import { Label } from '@hcengineering/ui'

  import { lkSessionConnected } from '../../liveKitClient'
  import { getLiveMeetings } from '../../office'
  import love from '../../plugin'
  import { infos, meetings, myInfo, rooms } from '../../stores'
  import MeetingCard from './MeetingCard.svelte'

  export let now: number

  // The server removes my presence a moment after I leave; until then the local connection decides what is mine
  $: live = getLiveMeetings($meetings, $rooms, $infos, $lkSessionConnected ? $myInfo?.meeting : undefined)
</script>

{#if live.length > 0}
  <div class="flex-col flex-gap-2">
    <div class="flex-row-center flex-gap-2 min-h-8">
      <span class="fs-title"><Label label={love.string.LiveNow} /></span>
      <span class="content-dark-color">{live.length}</span>
    </div>
    <div class="cards">
      {#each live as item (item.meeting._id)}
        <MeetingCard live={item} {now} />
      {/each}
    </div>
  </div>
{/if}

<style lang="scss">
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(17rem, 100%), 1fr));
    gap: var(--spacing-1_5);
  }
</style>
