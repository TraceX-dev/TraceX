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
  import {
    ButtonIcon,
    CheckBox,
    Component,
    IconMoreV,
    Label,
    Loading,
    showPopup,
    Spinner,
    StateTag,
    StateType
  } from '@hcengineering/ui'
  import activity from '@hcengineering/activity'
  import notification, {
    ActivityNotificationViewlet,
    DisplayInboxNotification,
    DocNotifyContext,
    DisplayActivityInboxNotification,
    InboxNotification
  } from '@hcengineering/notification'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { getDocTitle, getDocIdentifier, Menu } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'
  import { AccountRole, Class, Doc, getCurrentAccount, Ref, WithLookup } from '@hcengineering/core'
  import chunter, { ChatMessage } from '@hcengineering/chunter'
  import { extractReferences } from '@hcengineering/text'
  import { getPersonRefsByPersonIds } from '@hcengineering/contact-resources'
  import { getCurrentEmployee, Person } from '@hcengineering/contact'

  import InboxNotificationPresenter from './inbox/InboxNotificationPresenter.svelte'
  import NotifyContextIcon from './NotifyContextIcon.svelte'
  import { isActivityNotification, isMentionNotification } from '../utils'

  export let value: DocNotifyContext
  export let notifications: WithLookup<DisplayInboxNotification>[]
  export let viewlets: ActivityNotificationViewlet[] = []
  export let isArchiving = false
  export let archived = false

  const maxNotifications = 3

  const account = getCurrentAccount()
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const dispatch = createEventDispatcher()
  const query = createQuery()

  let object: Doc | undefined = undefined
  let isLoading = true

  $: query.query(
    value.objectClass,
    { _id: value.objectId, space: value.objectSpace },
    (res) => {
      object = res[0]
      isLoading = false
    },
    { limit: 1 }
  )

  $: if (object !== undefined && object?._id !== value.objectId) {
    object = undefined
    isLoading = true
  }

  let isActionMenuOpened = false
  let unreadCount = 0

  $: unreadCount = notifications.filter(({ isViewed }) => !isViewed).length

  let idTitle: string | undefined
  let title: string | undefined

  $: object &&
    getDocIdentifier(client, object._id, object._class, object).then((res) => {
      idTitle = res
    })

  $: object &&
    getDocTitle(client, object._id, object._class, object).then((res) => {
      title = res
    })

  $: presenterMixin = hierarchy.classHierarchyMixin(value.objectClass, notification.mixin.NotificationContextPresenter)

  let groupedNotifications: Array<InboxNotification[]> = []

  // An unread mention gets a row of its own: grouped with the other messages of its author it would
  // be hidden behind the latest one.
  $: unreadMentions = notifications.filter((it) => !it.isViewed && mentionsMe(it))
  $: shownMentions = unreadMentions.slice(0, 1)
  $: void groupNotificationsByUser(withoutMentioned(notifications, shownMentions)).then((res) => {
    groupedNotifications = res
  })

  // Without the mentions shown in own rows and the regular notifications about the same messages.
  // The other mentions stay in the groups, so nothing disappears from the card.
  const me = getCurrentEmployee()

  // A mention in a document comes as a mention notification, a mention in a chat message as
  // the regular notification about that message.
  function mentionsMe (it: WithLookup<DisplayInboxNotification>): boolean {
    if (isMentionNotification(it)) return true
    if (!isActivityNotification(it)) return false
    const messages = (it as DisplayActivityInboxNotification).combinedMessages ?? []
    return messages.some(
      (message) =>
        isTextMessage(message._class) &&
        extractReferences((message as ChatMessage).message).some((reference) => reference.objectId === me)
    )
  }

  function withoutMentioned (
    notifications: WithLookup<DisplayInboxNotification>[],
    mentions: WithLookup<DisplayInboxNotification>[]
  ): WithLookup<DisplayInboxNotification>[] {
    if (mentions.length === 0) return notifications
    const mentionIds = new Set<Ref<Doc>>(mentions.map((it) => it._id))
    const mentionedIn = new Set<Ref<Doc>>(mentions.filter(isMentionNotification).map((it) => it.mentionedIn))
    return notifications.filter(
      (it) => !mentionIds.has(it._id) && !(isActivityNotification(it) && mentionedIn.has(it.attachedTo))
    )
  }

  function isTextMessage (_class: Ref<Class<Doc>>): boolean {
    return hierarchy.isDerived(_class, chunter.class.ChatMessage)
  }

  const canGroup = (it: InboxNotification): boolean => {
    if (isActivityNotification(it) && isTextMessage(it.attachedToClass)) {
      return true
    }

    return isMentionNotification(it) && isTextMessage(it.mentionedInClass)
  }

  async function groupNotificationsByUser (
    notifications: WithLookup<InboxNotification>[]
  ): Promise<Array<InboxNotification[]>> {
    const result: Array<InboxNotification[]> = []
    let group: InboxNotification[] = []
    let person: Ref<Person> | undefined = undefined
    const personRefByPersonId = await getPersonRefsByPersonIds(notifications.map((it) => it.createdBy ?? it.modifiedBy))

    for (const it of notifications) {
      const pid = it.createdBy ?? it.modifiedBy
      const curPerson = personRefByPersonId.get(pid)
      const allowGroup = canGroup(it)

      if (!allowGroup || curPerson === undefined) {
        if (group.length > 0) {
          result.push(group)
          group = []
          person = undefined
        }
        result.push([it])
        continue
      }

      if (curPerson === person || person === undefined) {
        group.push(it)
      } else {
        result.push(group)
        group = [it]
      }

      person = curPerson
    }

    if (group.length > 0) {
      result.push(group)
    }

    return result
  }

  function showMenu (ev: MouseEvent): void {
    ev.stopPropagation()
    ev.preventDefault()
    showPopup(
      Menu,
      {
        object: value,
        baseMenuClass: notification.class.DocNotifyContext,
        excludedActions: archived
          ? [
              notification.action.ArchiveContextNotifications,
              notification.action.ReadNotifyContext,
              notification.action.UnReadNotifyContext
            ]
          : [notification.action.UnarchiveContextNotifications],
        mode: 'panel'
      },
      ev.target as HTMLElement,
      handleActionMenuClosed
    )
    handleActionMenuOpened()
  }

  function handleActionMenuOpened (): void {
    isActionMenuOpened = true
  }

  function handleActionMenuClosed (): void {
    isActionMenuOpened = false
  }

  async function checkContext (): Promise<void> {
    dispatch('archive')
  }

  // function canShowTooltip (group: InboxNotification[]): boolean {
  //   const first = group[0]
  //
  //   return canGroup(first)
  // }

  function getKey (group: InboxNotification[]): string {
    return group.map((it) => it._id).join('-')
  }
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="card"
  on:click={() => {
    dispatch('click', { context: value, object })
  }}
>
  {#if isLoading}
    <div class="loading">
      <Loading />
    </div>
  {:else if object}
    <div class="header">
      <NotifyContextIcon {value} notifyCount={unreadCount} {object} />

      <div class="labels">
        {#if presenterMixin?.labelPresenter}
          <Component is={presenterMixin.labelPresenter} props={{ context: value, object }} />
        {:else}
          {#if idTitle}
            <span class="overflow-label clear-mins" title={idTitle}>{idTitle}</span>
          {:else}
            <Label label={hierarchy.getClass(value.objectClass).label} />
          {/if}
          <span class="title overflow-label clear-mins" {title}>
            {#if title}
              {title}
            {:else}
              <Label label={hierarchy.getClass(value.objectClass).label} />
            {/if}
          </span>
        {/if}
        {#if unreadMentions.length > 0}
          <!-- The labels are a column: without the wrapper the tag is stretched to its width. -->
          <div class="flex-row-center">
            <StateTag type={StateType.Primary} label={activity.string.Mentioned} />
          </div>
        {/if}
      </div>

      <div class="actions clear-mins">
        <div class="flex-center min-w-6">
          {#if isArchiving}
            <Spinner size="small" />
          {:else if account.role !== AccountRole.ReadOnlyGuest}
            <CheckBox checked={archived} kind="todo" size="medium" on:value={checkContext} />
          {/if}
        </div>
        <ButtonIcon
          icon={IconMoreV}
          size="small"
          kind="tertiary"
          inheritColor
          pressed={isActionMenuOpened}
          on:click={showMenu}
        />
      </div>
    </div>
    <div class="content">
      <div class="notifications">
        {#each shownMentions as mention (mention._id)}
          <div class="notification">
            <div class="embeddedMarker" />
            <InboxNotificationPresenter
              value={mention}
              {object}
              {viewlets}
              space={value.space}
              on:click={(e) => {
                e.preventDefault()
                e.stopPropagation()
                dispatch('click', { context: value, notification: mention, object })
              }}
            />
          </div>
        {/each}
        {#each groupedNotifications.slice(0, maxNotifications - shownMentions.length) as group (getKey(group))}
          <div class="notification">
            <!--          use:tooltip={canShowTooltip(group)-->
            <!--            ? {-->
            <!--                component: MessagesPopup,-->
            <!--                props: { context: value, notifications: group }-->
            <!--              }-->
            <!--            : undefined}-->

            <div class="embeddedMarker" />
            <InboxNotificationPresenter
              value={group[0]}
              {object}
              {viewlets}
              space={value.space}
              on:click={(e) => {
                e.preventDefault()
                e.stopPropagation()
                dispatch('click', { context: value, notification: group[0], object })
              }}
            />
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div class="header">
      <NotifyContextIcon {value} notifyCount={unreadCount} {object} />

      <div class="labels">
        <Label label={hierarchy.getClass(value.objectClass).label} />
      </div>

      <div class="actions clear-mins">
        <div class="flex-center">
          {#if isArchiving}
            <Spinner size="small" />
          {:else}
            <CheckBox checked={archived} kind="todo" size="medium" on:value={checkContext} />
          {/if}
        </div>
        <ButtonIcon
          icon={IconMoreV}
          size="small"
          kind="tertiary"
          inheritColor
          pressed={isActionMenuOpened}
          on:click={showMenu}
        />
      </div>
    </div>
    <div class="content mt-2">
      <Label label={notification.string.NoAccessToObject} />
    </div>
  {/if}
</div>

<style lang="scss">
  .card {
    display: flex;
    position: relative;
    flex-direction: column;
    cursor: pointer;
    padding: var(--spacing-1_5) var(--spacing-1);
    border-bottom: 1px solid var(--global-ui-BorderColor);
    min-height: 5.625rem;

    .header {
      position: relative;
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-left: var(--spacing-0_5);

      .actions {
        position: absolute;
        display: flex;
        align-items: center;
        justify-content: center;
        top: -0.5rem;
        right: 0.25rem;
        gap: 0.25rem;
        color: var(--global-secondary-TextColor);
      }
    }

    .title {
      font-weight: 400;
      color: var(--global-primary-TextColor);
      min-width: 0;
      margin-right: 1rem;
    }
  }

  .notifications {
    display: flex;
    width: 100%;
    min-width: 0;
    flex-direction: column;
    margin-top: var(--spacing-1);
    margin-left: var(--spacing-2_5);
  }

  .notification {
    position: relative;
    cursor: pointer;
    -webkit-user-select: none;
    user-select: none;

    .embeddedMarker {
      position: absolute;
      min-width: 0.25rem;
      border-radius: 0;
      height: 100%;
      background: var(--global-ui-highlight-BackgroundColor);
    }

    &:first-child {
      .embeddedMarker {
        border-top-left-radius: 0.5rem;
        border-top-right-radius: 0.5rem;
      }
    }

    &:hover {
      .embeddedMarker {
        border-radius: 0.5rem;
        background: var(--global-primary-LinkColor);
      }
    }

    &:last-child {
      .embeddedMarker {
        border-bottom-left-radius: 0.5rem;
        border-bottom-right-radius: 0.5rem;
      }
    }
  }

  .labels {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: var(--global-primary-TextColor);
    font-weight: 600;
    font-size: 0.875rem;
    gap: 0.25rem;
    min-width: 0;
    overflow: hidden;
    margin-right: 4rem;
  }

  .content {
    display: flex;
    width: 100%;
  }

  .loading {
    display: flex;
    align-items: center;
    flex: 1;
  }
</style>
