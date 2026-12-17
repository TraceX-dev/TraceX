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
  import { Icon, Label, TimeSince, tooltip } from '@hcengineering/ui'
  import { openDoc } from '@hcengineering/view-resources'

  import { getShortMeetingTitle } from '../../office'
  import love from '../../plugin'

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

  async function open (meeting: MeetingMinutes): Promise<void> {
    await openDoc(client.getHierarchy(), meeting)
  }
</script>

{#if loaded && past.length > 0}
  <div class="flex-col flex-gap-2 min-w-0">
    <div class="flex-row-center min-h-8"><span class="fs-title"><Label label={love.string.Past} /></span></div>
    <div class="list flex-col">
      {#each past as meeting (meeting._id)}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="row flex-row-center flex-gap-3 cursor-pointer" on:click={() => open(meeting)}>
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
      {/each}
    </div>
  </div>
{/if}

<style lang="scss">
  .list {
    border: 1px solid var(--theme-divider-color);
    border-radius: var(--medium-BorderRadius);
    background-color: var(--theme-panel-color);
  }
  .row {
    padding: var(--spacing-1) var(--spacing-2);
    min-height: 2.75rem;

    &:not(:last-child) {
      border-bottom: 1px solid var(--theme-divider-color);
    }
  }
  .row:hover {
    background-color: var(--theme-button-hovered);
  }
  .row:first-child {
    border-radius: var(--medium-BorderRadius) var(--medium-BorderRadius) 0 0;
  }
  .row:last-child {
    border-radius: 0 0 var(--medium-BorderRadius) var(--medium-BorderRadius);
  }
  .row:only-child {
    border-radius: var(--medium-BorderRadius);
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
