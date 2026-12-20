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
  import type { ManagedInviteLink } from '@hcengineering/account-client'
  import { employeeByAccountStore, PersonPresenter } from '@hcengineering/contact-resources'
  import core, { type InviteAccess, type Ref, type UserGroup } from '@hcengineering/core'
  import login from '@hcengineering/login'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { copyTextToClipboard, createQuery, getClient, MessageBox } from '@hcengineering/presentation'
  import view from '@hcengineering/view'
  import { Button, ButtonIcon, IconCopy, IconDelete, Label, Loading, showPopup, TimeSince } from '@hcengineering/ui'
  import { onMount } from 'svelte'

  import {
    formatInviteDate,
    formatInviteId,
    getInviteLinkUrl,
    getInviteRoleLabel,
    type InviteLinkSummaryItem
  } from '../inviteLinks'
  import { getAccountClient } from '../utils'
  import InviteLinkSummary from './InviteLinkSummary.svelte'

  const isSecureContext = window.isSecureContext

  let inviteLinks: ManagedInviteLink[] = []
  let loading = true
  let listError = false
  let actionError = false
  let copiedId: string | undefined

  // Names of the groups members joining by a link are added to
  let groupNames = new Map<string, string>()
  const groupsQuery = createQuery()
  groupsQuery.query(core.class.UserGroup, {}, (result: UserGroup[]) => {
    groupNames = new Map(result.map((group) => [group._id, group.name]))
  })
  // Groups of a link are kept in the workspace; the link refers to them by `accessRef`
  let accessGroups = new Map<string, string[]>()
  const accessQuery = createQuery()
  accessQuery.query(core.class.InviteAccess, {}, (result: InviteAccess[]) => {
    accessGroups = new Map(result.map((access) => [access._id, access.groups]))
  })

  async function load (): Promise<void> {
    loading = true
    listError = false
    try {
      inviteLinks = await getAccountClient().getActiveInviteLinks()
    } catch {
      listError = true
    } finally {
      loading = false
    }
  }

  function summarizeAccess (
    invite: ManagedInviteLink,
    names: Map<string, string>,
    access: Map<string, string[]>
  ): InviteLinkSummaryItem[] {
    const groups = invite.accessRef !== undefined ? (access.get(invite.accessRef) ?? []) : []
    return [
      { label: getInviteRoleLabel(invite.role) },
      invite.remainingUses < 0
        ? { label: login.string.UnlimitedUses }
        : { label: login.string.RemainingUses, params: { count: invite.remainingUses } },
      ...summarizeGroups(groups, names)
    ]
  }

  /** Names of the link's groups; removed groups are not applied and not shown. */
  function summarizeGroups (groups: string[], names: Map<string, string>): InviteLinkSummaryItem[] {
    if (groups.length === 0) return []
    const known = groups.map((group) => names.get(group)).filter((name): name is string => name !== undefined)
    return known.length > 0
      ? [{ label: getEmbeddedLabel(known.join(', ')) }]
      : [{ label: core.string.NumberUserGroups, params: { count: 0 } }]
  }

  function summarizeExpiration (invite: ManagedInviteLink): InviteLinkSummaryItem[] {
    return [
      invite.expiresOn > 0
        ? { label: login.string.InviteLinkExpires, params: { date: formatInviteDate(invite.expiresOn) } }
        : { label: login.string.NoExpiration }
    ]
  }

  async function copy (invite: ManagedInviteLink): Promise<void> {
    actionError = false
    try {
      await copyTextToClipboard(getInviteLinkUrl(invite.id))
      copiedId = invite.id
      setTimeout(() => {
        if (copiedId === invite.id) copiedId = undefined
      }, 1500)
    } catch {
      actionError = true
    }
  }

  /** The access document of a revoked link is not needed any more; a failure only leaves an unused document. */
  async function removeAccess (invite: ManagedInviteLink): Promise<void> {
    if (invite.accessRef === undefined || !accessGroups.has(invite.accessRef)) return
    try {
      const _id = invite.accessRef as Ref<InviteAccess>
      await getClient().removeDoc(core.class.InviteAccess, core.space.UserGroups, _id)
    } catch (err) {
      console.error(err)
    }
  }

  function revoke (invite: ManagedInviteLink): void {
    showPopup(MessageBox, {
      label: login.string.RevokeInviteLink,
      message: login.string.RevokeInviteLinkConfirm,
      okLabel: login.string.RevokeInviteLink,
      dangerous: true,
      action: async () => {
        actionError = false
        try {
          await getAccountClient().revokeInviteLink(invite.id)
          inviteLinks = inviteLinks.filter((item) => item.id !== invite.id)
          await removeAccess(invite)
        } catch {
          actionError = true
        }
      }
    })
  }

  onMount(() => {
    void load()
  })
</script>

{#if loading}
  <Loading />
{:else if listError}
  <div class="flex-row-center flex-gap-2">
    <span class="error-color"><Label label={login.string.InviteLinksLoadError} /></span>
    <Button label={login.string.RetryInviteLinks} size={'small'} on:click={() => void load()} />
  </div>
{:else if inviteLinks.length === 0}
  <span class="content-dark-color"><Label label={login.string.NoActiveInviteLinks} /></span>
{:else}
  {#if actionError}
    <div class="error-color mb-2"><Label label={login.string.InviteLinkError} /></div>
  {/if}
  <div class="flex-col">
    {#each inviteLinks as invite (invite.id)}
      {@const creator = invite.createdBy !== undefined ? $employeeByAccountStore.get(invite.createdBy) : undefined}
      <div class="link-row flex-between flex-gap-4">
        <div class="flex-col flex-gap-0-5 clear-mins">
          <div class="flex-row-center flex-wrap flex-gap-4">
            <!-- Shortened inviteId parameter of the link URL -->
            <span class="link-id font-medium caption-color" data-id="invite-link-id">{formatInviteId(invite.id)}</span>
            <InviteLinkSummary items={summarizeAccess(invite, groupNames, accessGroups)} />
          </div>
          <InviteLinkSummary muted singleLine items={summarizeExpiration(invite)}>
            {#if creator !== undefined}
              <span class="invite-summary-part min-w-0">
                <PersonPresenter value={creator} shouldShowAvatar={false} colorInherit noUnderline shrink />
              </span>
            {/if}
            {#if invite.createdOn !== undefined}
              <span class="invite-summary-part"><TimeSince value={invite.createdOn} /></span>
            {/if}
          </InviteLinkSummary>
        </div>
        <div class="flex-row-center flex-no-shrink flex-gap-1">
          {#if isSecureContext}
            <ButtonIcon
              icon={IconCopy}
              kind={'tertiary'}
              size={'small'}
              tooltip={{ label: copiedId === invite.id ? view.string.Copied : view.string.CopyToClipboard }}
              on:click={() => void copy(invite)}
            />
          {/if}
          <ButtonIcon
            icon={IconDelete}
            kind={'tertiary'}
            size={'small'}
            tooltip={{ label: login.string.RevokeInviteLink }}
            on:click={() => {
              revoke(invite)
            }}
          />
        </div>
      </div>
    {/each}
  </div>
{/if}

<style lang="scss">
  .link-row {
    padding: 0.625rem 0;

    & + .link-row {
      border-top: 1px solid var(--theme-divider-color);
    }
  }

  .link-id {
    font-family: var(--mono-font);
  }
</style>
