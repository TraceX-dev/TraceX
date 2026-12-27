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
  import { type DocumentQuery, type Ref } from '@hcengineering/core'
  import { type MeetingMinutes, type Room } from '@hcengineering/love'
  import { getClient } from '@hcengineering/presentation'
  import { Icon, IconCheck, Loading, resizeObserver } from '@hcengineering/ui'
  import view, { type Filter } from '@hcengineering/view'
  import { FILTER_DEBOUNCE_MS } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'

  import love from '../../plugin'
  import { listedMeetingsQuery, rooms } from '../../stores'
  import RoomPresenter from '../RoomPresenter.svelte'

  export let filter: Filter
  export let onChange: (e: Filter) => void

  filter.modes = filter.modes ?? [view.filter.FilterObjectIn, view.filter.FilterObjectNin]
  filter.mode = filter.mode ?? filter.modes[0]

  const client = getClient()
  const dispatch = createEventDispatcher()

  let listed: Set<Ref<Room>> | undefined
  let updateTimeout: any

  $: void load($listedMeetingsQuery)
  // A selected room stays in the list, so it can be unselected after switching to the other meetings
  $: values = $rooms.filter((it) => listed?.has(it._id) === true || filter.value.includes(it._id))

  async function load (query: DocumentQuery<MeetingMinutes>): Promise<void> {
    const meetings = await client.findAll(love.class.MeetingMinutes, query, { projection: { attachedTo: 1 } })
    if (query !== $listedMeetingsQuery) return
    listed = new Set(meetings.map((it) => it.attachedTo as Ref<Room>))
  }

  function toggle (room: Ref<Room>): void {
    filter.value = filter.value.includes(room) ? filter.value.filter((it) => it !== room) : [...filter.value, room]
    clearTimeout(updateTimeout)
    updateTimeout = setTimeout(() => {
      onChange(filter)
    }, FILTER_DEBOUNCE_MS)
  }
</script>

<div class="selectPopup" use:resizeObserver={() => dispatch('changeContent')}>
  <div class="menu-space" />
  <div class="scroll">
    <div class="box">
      {#if listed === undefined}
        <Loading />
      {:else}
        {#each values as room (room._id)}
          <button
            class="menu-item no-focus content-pointer-events-none"
            on:click={() => {
              toggle(room._id)
            }}
          >
            <div class="flex-between w-full">
              <RoomPresenter value={room} disabled />
              <div class="pointer-events-none">
                {#if filter.value.includes(room._id)}
                  <Icon icon={IconCheck} size={'small'} />
                {/if}
              </div>
            </div>
          </button>
        {/each}
      {/if}
    </div>
  </div>
  <div class="menu-space" />
</div>
