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
  import activity from '@hcengineering/activity'
  import contact, { type Employee } from '@hcengineering/contact'
  import { CombineAvatars, employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import core, {
    getCurrentAccount,
    notEmpty,
    SortingOrder,
    type AccountUuid,
    type Collaborator,
    type Ref
  } from '@hcengineering/core'
  import { MeetingStatus, type MeetingMinutes } from '@hcengineering/love'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import {
    getCurrentResolvedLocation,
    Icon,
    InteractiveListView,
    Label,
    navigate,
    TimeSince,
    tooltip
  } from '@hcengineering/ui'
  import { openDoc } from '@hcengineering/view-resources'

  import { getShortMeetingTitle } from '../../office'
  import love from '../../plugin'
  import { officeSpecials } from '../../types'

  export let limit: number = 3

  const account = getCurrentAccount().uuid
  const client = getClient()
  const mineQuery = createQuery()
  const meetingsQuery = createQuery()
  const participantsQuery = createQuery()

  // Meetings the current user took part in: the server makes everyone who joins a collaborator
  let mine: Array<Ref<MeetingMinutes>> = []
  let past: MeetingMinutes[] = []
  let collaborators: Collaborator[] = []
  let loaded = false

  $: mineQuery.query(
    core.class.Collaborator,
    { collaborator: account, attachedToClass: love.class.MeetingMinutes },
    (res) => {
      mine = res.map((it) => it.attachedTo as Ref<MeetingMinutes>)
    },
    { sort: { modifiedOn: SortingOrder.Descending }, limit: 50 }
  )

  $: meetingsQuery.query(
    love.class.MeetingMinutes,
    { _id: { $in: mine }, status: MeetingStatus.Finished },
    (res) => {
      past = res
      loaded = true
    },
    { sort: { createdOn: SortingOrder.Descending }, limit }
  )

  $: participantsQuery.query(core.class.Collaborator, { attachedTo: { $in: past.map((it) => it._id) } }, (res) => {
    collaborators = res
  })

  function getParticipants (
    meeting: MeetingMinutes,
    collaborators: Collaborator[],
    employees: Map<AccountUuid, Ref<Employee>>
  ): Array<Ref<Employee>> {
    return collaborators
      .filter((it) => it.attachedTo === meeting._id)
      .map((it) => employees.get(it.collaborator))
      .filter(notEmpty)
  }

  // The full history is the All meetings section of the navigator
  function showAll (): void {
    const loc = getCurrentResolvedLocation()
    navigate({ path: [...loc.path.slice(0, 3), officeSpecials.meetings] })
  }

  async function open (meeting: MeetingMinutes | undefined): Promise<void> {
    if (meeting === undefined) return
    await openDoc(client.getHierarchy(), meeting)
  }
</script>

{#if loaded && past.length > 0}
  <div class="flex-col flex-gap-2 min-w-0">
    <div class="flex-row-center flex-between min-h-8">
      <span class="fs-title"><Label label={love.string.Past} /></span>
      <button class="show-all" on:click={showAll}><Label label={love.string.ShowAll} /></button>
    </div>
    <!-- Render rows from `value`, not `past[item]`: when the list shifts, keyed rows are reused
         and the slot index lags behind, so a row would show one meeting and open another -->
    <InteractiveListView
      items={past}
      count={past.length}
      kind={'card'}
      noScroll
      updateOnMouse={false}
      getKey={(index) => past[index]?._id ?? index.toString()}
      on:click={(e) => open(past[e.detail])}
    >
      <svelte:fragment slot="item" let:value>
        {@const meeting = value}
        <div class="row flex-row-center flex-gap-3 cursor-pointer">
          <span class="title overflow-label">{getShortMeetingTitle(meeting.title)}</span>
          {#if (meeting.messages ?? 0) > 0}
            <span
              class="count flex-row-center flex-gap-1 flex-no-shrink"
              use:tooltip={{ label: activity.string.Messages }}
            >
              <Icon icon={contact.icon.Chat} size={'small'} />
              {meeting.messages}
            </span>
          {/if}
          {#if (meeting.transcription ?? 0) > 0}
            <span class="content-dark-color" use:tooltip={{ label: love.string.Transcription }}>
              <Icon icon={love.icon.MeetingMinutes} size={'small'} />
            </span>
          {/if}
          {#if (meeting.attachments ?? 0) > 0}
            <span class="content-dark-color" use:tooltip={{ label: love.string.Recording }}>
              <Icon icon={love.icon.Record} size={'small'} />
            </span>
          {/if}
          <span class="flex-grow" />
          <span class="time flex-no-shrink">
            <TimeSince value={meeting.meetingEnd ?? meeting.modifiedOn} />
          </span>
          <CombineAvatars
            _class={contact.mixin.Employee}
            items={getParticipants(meeting, collaborators, $employeeRefByAccountUuidStore)}
            size={'x-small'}
            limit={3}
          />
        </div>
      </svelte:fragment>
    </InteractiveListView>
  </div>
{/if}

<style lang="scss">
  .row {
    padding: var(--spacing-1) var(--spacing-2);
    min-height: 2.75rem;
  }
  .show-all {
    font-size: 0.8125rem;
    color: var(--theme-link-color);

    &:hover,
    &:focus-visible {
      text-decoration: underline;
    }
  }
  .count {
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
  .time {
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
  .title {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
</style>
