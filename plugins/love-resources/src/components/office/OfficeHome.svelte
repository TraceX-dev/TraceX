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
  import calendar from '@hcengineering/calendar'
  import contact, { type Employee } from '@hcengineering/contact'
  import { SelectUsersPopup } from '@hcengineering/contact-resources'
  import { type Ref } from '@hcengineering/core'
  import { type Room } from '@hcengineering/love'
  import {
    Breadcrumbs,
    eventToHTMLElement,
    Header,
    IconAdd,
    IconCalendar,
    Label,
    ModernButton,
    Scroller,
    SelectPopup,
    showPopup,
    type BreadcrumbItem,
    type SelectPopupValueType
  } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'

  import { sendInvites } from '../../invites'
  import { getSharedRooms } from '../../office'
  import love from '../../plugin'
  import { myOffice, rooms } from '../../stores'
  import MeetingMinutesTable from '../MeetingMinutesTable.svelte'
  import LiveNowSection from './LiveNowSection.svelte'
  import NewMeetingPopup from './NewMeetingPopup.svelte'
  import PastList from './PastList.svelte'
  import PeoplePanel from './PeoplePanel.svelte'
  import RoomsSection from './RoomsSection.svelte'
  import UpcomingList from './UpcomingList.svelte'

  const NOW_REFRESH_MS = 30 * 1000

  let view: 'home' | 'meetings' = 'home'

  // Durations and "join" availability are derived from the current time
  let now = Date.now()
  const timer = setInterval(() => {
    now = Date.now()
  }, NOW_REFRESH_MS)
  onDestroy(() => {
    clearInterval(timer)
  })

  let breadcrumbs: BreadcrumbItem[]
  $: breadcrumbs =
    view === 'home'
      ? [{ label: love.string.Office }]
      : [{ label: love.string.Office }, { label: love.string.AllMeetings }]

  // Meetings of shared rooms and of my own office; calls in offices of other people are not listed
  function getMeetingRooms (rooms: Room[], myOffice: Room | undefined): Room[] {
    const shared = getSharedRooms(rooms)
    return myOffice !== undefined ? [...shared, myOffice] : shared
  }

  function call (): void {
    showPopup(
      SelectUsersPopup,
      {
        okLabel: love.string.Call,
        skipCurrentAccount: true,
        skipInactive: true,
        showStatus: true
      },
      'top',
      (result?: Array<Ref<Employee>>) => {
        if (result != null) {
          void sendInvites(result)
        }
      }
    )
  }

  // One entry point for meetings: start an ad-hoc one now or schedule one in the calendar
  function newMeeting (e: MouseEvent): void {
    const value: SelectPopupValueType[] = [
      { id: 'now', icon: IconAdd, label: love.string.StartNow },
      { id: 'later', icon: IconCalendar, label: love.string.ScheduleForLater }
    ]
    showPopup(SelectPopup, { value }, eventToHTMLElement(e), (result) => {
      if (result === 'now') {
        showPopup(NewMeetingPopup, {}, 'top')
      } else if (result === 'later') {
        showPopup(calendar.component.CreateEvent, { withTime: true }, 'top')
      }
    })
  }
</script>

<div class="hulyComponent">
  <Header adaptive={'disabled'}>
    <Breadcrumbs
      items={breadcrumbs}
      selected={breadcrumbs.length - 1}
      on:select={(ev) => {
        if (ev.detail === 0) view = 'home'
      }}
    />
    <svelte:fragment slot="actions">
      {#if view === 'home'}
        <button class="all-meetings" on:click={() => (view = 'meetings')}>
          <Label label={love.string.AllMeetings} />
        </button>
      {/if}
      <ModernButton icon={contact.icon.Phone} label={love.string.Call} size={'small'} on:click={call} />
      <ModernButton
        icon={IconAdd}
        label={love.string.NewMeeting}
        kind={'primary'}
        size={'small'}
        hasMenu
        on:click={newMeeting}
      />
    </svelte:fragment>
  </Header>
  {#if view === 'meetings'}
    <div class="hulyComponent-content__column content">
      <MeetingMinutesTable rooms={getMeetingRooms($rooms, $myOffice)} on:open />
    </div>
  {:else}
    <div class="page">
      <Scroller>
        <div class="home">
          <div class="main flex-col">
            <LiveNowSection {now} />
            <RoomsSection {now} />
            <div class="meetings">
              <UpcomingList {now} />
              <PastList />
            </div>
          </div>
          <div class="side">
            <PeoplePanel />
          </div>
        </div>
      </Scroller>
    </div>
  {/if}
</div>

<style lang="scss">
  // Sections are panels on a tinted page, so they read as blocks without relying on their borders
  .page {
    display: flex;
    flex-direction: column;
    flex-grow: 1;
    min-height: 0;
    background-color: var(--theme-bg-color);
    border-radius: 0 0 var(--small-focus-BorderRadius) var(--small-focus-BorderRadius);

    // Section titles lead the cards under them, whose own titles are medium
    :global(.fs-title) {
      font-weight: 600;
    }
  }
  // The dark theme has the same colour for the page and for panels: darken the page instead
  :global(.theme-dark) .page {
    background-color: var(--theme-back-color);
  }
  .all-meetings {
    padding: 0 var(--spacing-1);
    color: var(--theme-link-color);
    font-weight: 500;
    white-space: nowrap;

    &:hover {
      text-decoration: underline;
    }
    &:focus-visible {
      border-radius: var(--extra-small-BorderRadius);
      box-shadow: 0 0 0 2px var(--primary-button-default);
    }
  }
  .home {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--spacing-3);
    padding: var(--spacing-3);
  }
  .main {
    flex: 1 1 36rem;
    gap: var(--spacing-4);
    min-width: 0;
  }
  .side {
    flex: 1 1 18rem;
    max-width: 24rem;
    min-width: 0;
  }
  .meetings {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    gap: var(--spacing-3);

    // Both lists hide themselves when they have nothing to show; Svelte leaves empty text anchors, so :empty does not match
    &:not(:has(> *)) {
      display: none;
    }
  }
</style>
