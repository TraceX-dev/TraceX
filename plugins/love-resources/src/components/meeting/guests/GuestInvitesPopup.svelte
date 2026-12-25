<!--
//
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
//
-->
<script lang="ts">
  import { formatName } from '@hcengineering/contact'
  import { employeeByAccountStore } from '@hcengineering/contact-resources'
  import { SortingOrder } from '@hcengineering/core'
  import { MeetingStatus, type MeetingGuest, type MeetingGuestInvite, type MeetingMinutes } from '@hcengineering/love'
  import presentation, { copyTextToClipboard, createQuery } from '@hcengineering/presentation'
  import { getCurrentLanguage, themeStore } from '@hcengineering/theme'
  import { Label, Modal, ModernButton, ticker } from '@hcengineering/ui'
  import { createEventDispatcher, onDestroy } from 'svelte'

  import { countInviteVisits, formatStartTime, getGuestInviteState, type GuestInviteState } from '../../../guest-list'
  import { createGuestInviteLink, runGuestAction, type CreatedGuestInvite } from '../../../guests'
  import { getLoveClient } from '../../../loveClient'
  import love from '../../../plugin'

  export let meeting: MeetingMinutes

  const COPIED_LABEL_MS = 3000

  const dispatch = createEventDispatcher<{ close: undefined }>()
  const invitesQuery = createQuery()
  const guestsQuery = createQuery()
  const meetingQuery = createQuery()

  let invites: MeetingGuestInvite[] = []
  let guests: MeetingGuest[] = []
  let created: CreatedGuestInvite | undefined
  let copied = false
  let copiedTimer: ReturnType<typeof setTimeout> | undefined
  let creating = false
  let finished = meeting.status === MeetingStatus.Finished

  $: invitesQuery.query(
    love.class.MeetingGuestInvite,
    { attachedTo: meeting._id },
    (res) => {
      invites = res
    },
    { sort: { createdOn: SortingOrder.Descending } }
  )
  $: guestsQuery.query(love.class.MeetingGuest, { attachedTo: meeting._id }, (res) => {
    guests = res
  })

  $: meetingQuery.query(love.class.MeetingMinutes, { _id: meeting._id }, (res) => {
    finished = res[0]?.status === MeetingStatus.Finished
  })

  $: if (isRevoked(created, invites)) created = undefined

  function isRevoked (invite: CreatedGuestInvite | undefined, invites: MeetingGuestInvite[]): boolean {
    return invites.some((it) => it._id === invite?.inviteId && it.revokedOn !== undefined)
  }

  const stateLabels = {
    active: love.string.GuestInviteActive,
    revoked: love.string.GuestInviteRevoked,
    expired: love.string.GuestInviteExpired
  }

  function getState (invite: MeetingGuestInvite, now: number): GuestInviteState {
    return getGuestInviteState(invite, now)
  }

  function formatDate (date: number): string {
    return new Date(date).toLocaleString(getCurrentLanguage(), { dateStyle: 'medium', timeStyle: 'short' })
  }

  async function create (): Promise<void> {
    creating = true
    const result = await createGuestInviteLink(meeting._id)
    creating = false
    if (result === undefined) return
    created = result
    copied = false
  }

  async function copy (): Promise<void> {
    if (created === undefined) return
    await copyTextToClipboard(created.link)
    copied = true
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied = false
    }, COPIED_LABEL_MS)
  }

  onDestroy(() => {
    clearTimeout(copiedTimer)
  })

  async function revoke (invite: MeetingGuestInvite): Promise<void> {
    await runGuestAction(async () => {
      await getLoveClient().revokeGuestInvite(meeting._id, invite._id)
    })
  }
</script>

<Modal label={love.string.InviteExternalParticipants} type={'type-popup'} width={'medium'} hideFooter on:close>
  <div class="content">
    <div class="details">
      {#if meeting.title !== undefined}
        <div class="meeting">
          {meeting.title}
          {#if meeting.meetingScheduledDate !== undefined}
            · {formatStartTime(meeting.meetingScheduledDate, $ticker, $themeStore.language)}
          {/if}
        </div>
      {/if}
      <Label label={love.string.GuestInvitesDescription} />
    </div>

    {#if created !== undefined}
      <div class="link">
        <span class="overflow-label flex-grow select-text">{created.link}</span>
        <ModernButton
          label={copied ? presentation.string.DocumentUrlCopied : presentation.string.CopyLink}
          kind={'primary'}
          size={'small'}
          on:click={copy}
        />
      </div>
      <div class="details"><Label label={love.string.GuestLinkShownOnce} /></div>
    {/if}
    {#if finished}
      <div class="title"><Label label={love.string.GuestPageFinished} /></div>
    {:else}
      <div>
        <ModernButton
          label={love.string.CreateGuestInvite}
          kind={created === undefined ? 'primary' : 'secondary'}
          size={'medium'}
          disabled={creating}
          on:click={create}
        />
      </div>
    {/if}

    {#if invites.length > 0}
      <div class="title"><Label label={love.string.GuestInvites} /></div>
      {#each invites as invite (invite._id)}
        {@const state = getState(invite, $ticker)}
        {@const author = $employeeByAccountStore.get(invite.issuedBy)}
        <div class="invite">
          <div class="flex-col flex-grow min-w-0">
            <div class="flex-row-center">
              <span class="state" class:active={state === 'active'}><Label label={stateLabels[state]} /></span>
            </div>
            <span class="details overflow-label">
              <Label label={love.string.GuestInviteUntil} params={{ date: formatDate(invite.expiresOn) }} />
              · <Label
                label={love.string.GuestInviteVisits}
                params={{ count: countInviteVisits(guests, invite._id) }}
              />
              {#if author !== undefined}
                · <Label label={love.string.GuestInviteCreatedBy} params={{ name: formatName(author.name) }} />
              {/if}
            </span>
          </div>
          {#if state === 'active'}
            <ModernButton
              label={love.string.RevokeGuestInvite}
              kind={'secondary'}
              size={'small'}
              on:click={() => revoke(invite)}
            />
          {/if}
        </div>
      {/each}
      <div class="notice"><Label label={love.string.GuestInvitesNotice} /></div>
    {/if}
  </div>
  <div slot="afterContent" class="hulyModal-footer">
    <ModernButton
      label={presentation.string.Close}
      kind={'secondary'}
      size={'medium'}
      on:click={() => {
        dispatch('close')
      }}
    />
  </div>
</Modal>

<style lang="scss">
  .content {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .details {
    font-size: 0.75rem;
    color: var(--theme-dark-color);
  }
  .title {
    margin-top: 0.5rem;
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .link,
  .invite {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
  }
  .meeting {
    margin-bottom: 0.25rem;
    font-weight: 500;
    color: var(--theme-caption-color);
    overflow-wrap: anywhere;
  }
  .state {
    margin-bottom: 0.25rem;
    padding: 0 0.375rem;
    font-weight: 500;
    font-size: 0.6875rem;
    line-height: 1.125rem;
    color: var(--theme-content-color);
    background-color: rgba(120, 130, 150, 0.16);
    border-radius: 0.25rem;

    &.active {
      color: var(--theme-caption-color);
      background-color: var(--theme-state-positive-background-hover);
    }
  }
  .notice {
    padding: 0.625rem 0.75rem;
    font-size: 0.75rem;
    line-height: 1.125rem;
    color: var(--theme-content-color);
    background-color: rgba(242, 153, 74, 0.12);
    border-radius: 0.5rem;
  }
</style>
