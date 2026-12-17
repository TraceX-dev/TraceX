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
  import { aiBotSocialIdentityStore } from '@hcengineering/ai-bot-resources'
  import { getCurrentEmployee, getName, type Employee, type Person } from '@hcengineering/contact'
  import { employeeByIdStore, loadUsersStatus, statusByUserStore } from '@hcengineering/contact-resources'
  import { type Ref } from '@hcengineering/core'
  import { isOffice, RoomAccess, type MeetingMinutes, type ParticipantInfo, type Room } from '@hcengineering/love'
  import { getClient } from '@hcengineering/presentation'
  import ui, { Icon, IconChevronDown, IconChevronRight, Label, SearchInput } from '@hcengineering/ui'
  import { onMount } from 'svelte'

  import { comparePersonStates, getPersonState, isMeetingVisible, matchesSearch, type PersonState } from '../../office'
  import love from '../../plugin'
  import { infos, meetings, myInfo, rooms } from '../../stores'
  import PersonRow from './PersonRow.svelte'

  interface PersonItem {
    employee: Employee
    name: string
    state: PersonState
    roomName: string | undefined
    meetingTitle: string | undefined
  }

  // Without a card of its own, as a part of the navigator
  export let embedded: boolean = false
  // Show this many online people until the list is expanded or searched
  export let limit: number | undefined = undefined

  const me = getCurrentEmployee()
  const hierarchy = getClient().getHierarchy()

  let search = ''
  let showOffline = false
  let expanded = false

  // The AI bot is an employee too, but it is not a person to call or message
  let aiBot: Ref<Person> | undefined
  $: aiBot = $aiBotSocialIdentityStore?.attachedTo

  function getItems (
    employees: Employee[],
    online: Set<string>,
    infos: ParticipantInfo[],
    meetings: MeetingMinutes[],
    rooms: Room[],
    myMeeting: Ref<MeetingMinutes> | undefined,
    aiBot: Ref<Person> | undefined
  ): PersonItem[] {
    const infoByPerson = new Map<Ref<Person>, ParticipantInfo>(infos.map((it) => [it.person, it]))
    const dnd = new Set<Ref<Person>>()
    for (const room of rooms) {
      if (isOffice(room) && room.person !== null && room.access === RoomAccess.DND) dnd.add(room.person)
    }
    const result: PersonItem[] = []
    for (const employee of employees) {
      if (!employee.active || employee.role === 'GUEST' || employee._id === aiBot) continue
      const info = infoByPerson.get(employee._id)
      const meeting = info !== undefined ? meetings.find((it) => it._id === info.meeting) : undefined
      const room = meeting !== undefined ? rooms.find((it) => it._id === meeting.attachedTo) : undefined
      const isOnline = employee.personUuid !== undefined && online.has(employee.personUuid)
      // Private meetings and direct calls show "In a call"; a shared room is named, an ad-hoc meeting shows its purpose
      const visible = meeting !== undefined && isMeetingVisible(meeting, room, myMeeting)
      const shared = room !== undefined && !isOffice(room)
      result.push({
        employee,
        name: getName(hierarchy, employee),
        state: getPersonState(isOnline, info !== undefined, dnd.has(employee._id)),
        roomName: visible && shared ? room.name : undefined,
        meetingTitle: visible && !shared ? meeting.title : undefined
      })
    }
    return result.sort((a, b) => comparePersonStates(a.state, b.state) || a.name.localeCompare(b.name))
  }

  $: online = new Set<string>(
    Array.from($statusByUserStore.values())
      .filter((it) => it.online)
      .map((it) => it.user)
  )
  $: items = getItems(
    Array.from($employeeByIdStore.values()),
    online,
    $infos,
    $meetings,
    $rooms,
    $myInfo?.meeting,
    aiBot
  )
  $: filtered = items.filter((it) => matchesSearch(search, it.name))
  $: present = filtered.filter((it) => it.state !== 'offline')
  $: offline = filtered.filter((it) => it.state === 'offline')
  $: searching = search.trim() !== ''
  $: limited = limit !== undefined && !expanded && !searching
  $: shown = limited ? present.slice(0, limit) : present
  $: canExpand = limit !== undefined && !searching && present.length > limit
  $: offlineShown = showOffline || searching
  $: onlineCount = items.filter((it) => it.state !== 'offline').length

  onMount(() => {
    loadUsersStatus()
  })
</script>

<div class="panel flex-col flex-gap-2" class:embedded>
  <div class="flex-between min-h-8">
    <span class="fs-title"><Label label={love.string.People} /></span>
    <span class="content-dark-color"><Label label={love.string.OnlineCount} params={{ count: onlineCount }} /></span>
  </div>
  <SearchInput bind:value={search} placeholder={love.string.FindPerson} delay={100} width={'100%'} />
  <div class="flex-col">
    {#each shown as item (item.employee._id)}
      <PersonRow
        employee={item.employee}
        state={item.state}
        roomName={item.roomName}
        meetingTitle={item.meetingTitle}
        isMe={item.employee._id === me}
        compact={embedded}
      />
    {/each}
    {#if canExpand}
      <button class="expand" on:click={() => (expanded = !expanded)}>
        <Label label={expanded ? ui.string.ShowLess : ui.string.ShowMore} />
      </button>
    {/if}
    {#if offline.length > 0}
      <!-- svelte-ignore a11y-click-events-have-key-events -->
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <span
        class="offline-toggle flex-row-center flex-gap-1 cursor-pointer content-dark-color"
        on:click={() => (showOffline = !showOffline)}
      >
        <Icon icon={offlineShown ? IconChevronDown : IconChevronRight} size={'small'} />
        <Label label={love.string.OfflineCount} params={{ count: offline.length }} />
      </span>
      {#if offlineShown}
        {#each offline as item (item.employee._id)}
          <PersonRow employee={item.employee} state={item.state} isMe={item.employee._id === me} compact={embedded} />
        {/each}
      {/if}
    {/if}
  </div>
</div>

<style lang="scss">
  .panel {
    padding: var(--spacing-2);
    border: 1px solid var(--theme-divider-color);
    border-radius: var(--medium-BorderRadius);
    background-color: var(--theme-panel-color);
  }
  .panel.embedded {
    padding: var(--spacing-1) var(--spacing-1_5);
    border: none;
    border-radius: 0;
    background-color: transparent;
  }
  .expand {
    align-self: flex-start;
    padding: var(--spacing-1) var(--spacing-0_5);
    color: var(--theme-link-color);
    font-weight: 500;

    &:hover {
      text-decoration: underline;
    }
    &:focus-visible {
      border-radius: var(--extra-small-BorderRadius);
      box-shadow: 0 0 0 2px var(--primary-button-default);
    }
  }
  .offline-toggle {
    padding: var(--spacing-1) 0;
  }
</style>
