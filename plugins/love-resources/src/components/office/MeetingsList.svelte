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
  import core, { getCurrentAccount, type DocumentQuery, type Ref } from '@hcengineering/core'
  import { type MeetingMinutes } from '@hcengineering/love'
  import { createQuery } from '@hcengineering/presentation'
  import { Loading } from '@hcengineering/ui'
  import { FilterBar } from '@hcengineering/view-resources'

  import { getMeetingsQuery, getSharedRooms } from '../../office'
  import love from '../../plugin'
  import { listedMeetingsQuery, rooms } from '../../stores'
  import { type MeetingsMode } from '../../types'
  import MeetingMinutesTable from '../MeetingMinutesTable.svelte'

  export let mode: MeetingsMode
  export let search: string

  const mineQuery = createQuery()

  // The server makes everyone who joins a meeting its collaborator
  let mine: Array<Ref<MeetingMinutes>> | undefined
  mineQuery.query(
    core.class.Collaborator,
    { collaborator: getCurrentAccount().uuid, attachedToClass: love.class.MeetingMinutes },
    (res) => {
      mine = res.map((it) => it.attachedTo as Ref<MeetingMinutes>)
    }
  )

  $: loaded = mode === 'shared' || mine !== undefined
  $: baseQuery = getMeetingsQuery(mode, mine ?? [], getSharedRooms($rooms))
  $: $listedMeetingsQuery = baseQuery
  // Full-text search covers titles, transcripts and chat messages of meetings
  $: query = search.trim() === '' ? baseQuery : { ...baseQuery, $search: search.trim() }

  // The filter bar answers with the query combined with the filters
  let resultQuery: DocumentQuery<MeetingMinutes> | undefined
  // Do not show the result of the other mode while my meetings are loading
  $: if (!loaded) resultQuery = undefined
</script>

{#if loaded}
  <FilterBar
    _class={love.class.MeetingMinutes}
    space={undefined}
    {query}
    hideSaveButtons
    on:change={(e) => {
      resultQuery = e.detail
    }}
  />
{/if}
{#if resultQuery !== undefined}
  <div class="hulyComponent-content__column content">
    <MeetingMinutesTable query={resultQuery} />
  </div>
{:else}
  <Loading />
{/if}
