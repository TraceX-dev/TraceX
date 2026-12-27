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
  import calendar, { calendarId, type Calendar } from '@hcengineering/calendar'
  import contact from '@hcengineering/contact'
  import { CombineAvatars } from '@hcengineering/contact-resources'
  import { getCurrentAccount, SortingOrder, type Ref } from '@hcengineering/core'
  import { type MeetingEventLink, type MeetingMinutes } from '@hcengineering/love'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { getCurrentResolvedLocation, InteractiveListView, Label, ModernButton, navigate } from '@hcengineering/ui'
  import { openDoc } from '@hcengineering/view-resources'

  import { joinMeeting } from '../../meetings'
  import { getUpcomingItems, getUpcomingRange, startOfDay, type UpcomingItem } from '../../office'
  import love from '../../plugin'
  import { meetings } from '../../stores'

  export let now: number
  export let limit: number = 5

  const client = getClient()
  const calendarsQuery = createQuery()
  const query = createQuery()

  // The personal calendar is not always among the calendars created by the user, as in the planner
  const personalCalendar = `${getCurrentAccount().uuid}_calendar` as Ref<Calendar>
  let calendars: Array<Ref<Calendar>> = [personalCalendar]
  let events: MeetingEventLink[] = []
  let loaded = false

  // Every participant gets a copy of an event in their own calendar, so my meetings are the ones in my calendars,
  // as in the calendar view
  calendarsQuery.query(
    calendar.class.Calendar,
    { createdBy: { $in: getCurrentAccount().socialIds }, hidden: false },
    (res) => {
      calendars = [personalCalendar, ...res.map((it) => it._id).filter((it) => it !== personalCalendar)]
    }
  )

  // The nearest meetings of a week; the query is renewed when the day changes
  $: dayStart = startOfDay(now)
  $: range = getUpcomingRange(dayStart)
  $: query.query(
    love.mixin.MeetingEventLink,
    { calendar: { $in: calendars }, date: { $gte: range.from, $lt: range.to } },
    (res) => {
      events = res
      loaded = true
    },
    { sort: { date: SortingOrder.Ascending }, limit: 50 }
  )

  $: meetingById = new Map<Ref<MeetingMinutes>, MeetingMinutes>($meetings.map((it) => [it._id, it]))
  $: all = getUpcomingItems(events, meetingById, now)
  $: items = all.slice(0, limit)
  // The rest of the week is in the calendar: the Office has no full list of scheduled meetings
  $: hidden = all.length - items.length

  function openCalendar (): void {
    const loc = getCurrentResolvedLocation()
    navigate({ path: [loc.path[0], loc.path[1], calendarId] })
  }

  function formatTime (date: number, now: number): string {
    const time = new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    if (startOfDay(date) === startOfDay(now)) return time
    return `${new Date(date).toLocaleDateString([], { weekday: 'short' })}, ${time}`
  }

  async function open (item: UpcomingItem | undefined): Promise<void> {
    if (item === undefined) return
    await openDoc(client.getHierarchy(), item.meeting ?? item.event)
  }

  async function start (item: UpcomingItem): Promise<void> {
    if (item.meeting === undefined) return
    await joinMeeting(item.meeting)
  }
</script>

{#if loaded && items.length > 0}
  <div class="flex-col flex-gap-2 min-w-0">
    <div class="flex-row-center min-h-8"><span class="fs-title"><Label label={love.string.Upcoming} /></span></div>
    <!-- Render rows from `value`, not `items[index]`: see PastList -->
    <InteractiveListView
      {items}
      count={items.length}
      kind={'card'}
      noScroll
      updateOnMouse={false}
      getKey={(index) => items[index]?.event._id ?? index.toString()}
      on:click={(e) => open(items[e.detail])}
    >
      <svelte:fragment slot="item" let:value>
        {@const item = value}
        <div class="row flex-row-center flex-gap-3 cursor-pointer">
          <span class="time flex-no-shrink">{formatTime(item.event.date, now)}</span>
          <div class="flex-col flex-grow min-w-0">
            <span class="overflow-label">{item.event.title}</span>
            {#if item.kind === 'soon'}
              <span class="badge"><Label label={love.string.StartsInMinutes} params={{ count: item.minutes }} /></span>
            {:else if item.kind === 'overdue'}
              <span class="badge overdue">
                <Label label={love.string.WasDueMinutes} params={{ count: item.minutes }} />
              </span>
            {/if}
          </div>
          <CombineAvatars _class={contact.class.Person} items={item.event.participants} size={'x-small'} limit={2} />
          {#if item.kind !== 'later' && item.meeting !== undefined}
            <!-- svelte-ignore a11y-click-events-have-key-events -->
            <!-- svelte-ignore a11y-no-static-element-interactions -->
            <div class="flex-no-shrink" on:click|stopPropagation>
              <ModernButton label={love.string.Start} kind={'primary'} size={'small'} on:click={() => start(item)} />
            </div>
          {/if}
        </div>
      </svelte:fragment>
    </InteractiveListView>
    {#if hidden > 0}
      <button class="more" on:click={openCalendar}>
        <Label label={love.string.MoreInCalendar} params={{ count: hidden }} />
      </button>
    {/if}
  </div>
{/if}

<style lang="scss">
  .row {
    padding: var(--spacing-1) var(--spacing-2);
    min-height: 2.75rem;
  }
  .time {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .more {
    align-self: flex-start;
    padding: 0 var(--spacing-2);
    font-size: 0.8125rem;
    color: var(--theme-link-color);

    &:hover,
    &:focus-visible {
      text-decoration: underline;
    }
  }
  .badge {
    font-size: 0.75rem;
    color: var(--theme-state-positive-color);

    &.overdue {
      color: var(--theme-error-color);
    }
  }
</style>
