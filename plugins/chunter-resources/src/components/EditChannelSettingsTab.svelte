<!--
// Copyright © 2026 Hardcore Engineering Inc.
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
  import { Channel } from '@hcengineering/chunter'
  import { SpaceUserGroupsEditor } from '@hcengineering/contact-resources'
  import core, {
    AccountRole,
    getCurrentAccount,
    hasAccountRole,
    setWorkspaceGuestAutoJoinRoles
  } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Button, Label, Notice, ToggleWithLabel } from '@hcengineering/ui'
  import { permissions } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'

  import { ArchiveChannel } from '../index'
  import chunter from '../plugin'

  export let channel: Channel

  $: readonly = !$permissions.canEditSpace(channel)
  $: canArchive = $permissions.canArchiveSpace(channel)
  // Only maintainers bind groups, the server rejects others. Guests do not see groups at all.
  $: canManageGroups = $permissions.canManageWorkspace && !channel.archived
  $: showGroups =
    $permissions.canManageWorkspace ||
    ((channel.groups ?? []).length > 0 && hasAccountRole(getCurrentAccount(), AccountRole.User))

  const dispatch = createEventDispatcher()
  const client = getClient()
  const hierarchy = client.getHierarchy()

  let autoJoin = channel.autoJoin ?? false
  let autoJoinForRoles: AccountRole[] =
    channel.autoJoinForRoles != null ? hierarchy.clone(channel.autoJoinForRoles) : []

  function normalizeAutoJoinForRoles (roles: AccountRole[]): AccountRole[] | undefined {
    return roles.length > 0 ? [...roles] : undefined
  }

  async function persistAutoJoin (): Promise<void> {
    if (readonly) return
    await client.diffUpdate(channel, {
      autoJoin,
      autoJoinForRoles: normalizeAutoJoinForRoles(autoJoinForRoles)
    })
  }

  function setGuestAutoJoin (enabled: boolean): void {
    autoJoinForRoles = setWorkspaceGuestAutoJoinRoles(autoJoinForRoles, enabled)
    void persistAutoJoin()
  }
</script>

{#if channel}
  <div class="flex-col gap-4 p-2">
    {#if showGroups}
      <div class="flex-row-center gap-2">
        <Label label={core.string.UserGroups} />
        <SpaceUserGroupsEditor space={channel} readonly={!canManageGroups} dataId={'channel-user-groups'} />
      </div>
    {/if}
    <div class="flex-col flex-gap-2" data-id="channel-auto-join-toggle">
      <ToggleWithLabel
        label={chunter.string.AddNewEmployees}
        description={chunter.string.AddNewEmployeesDescr}
        align={'top'}
        strong
        disabled={readonly}
        bind:on={autoJoin}
        on:change={() => {
          void persistAutoJoin()
        }}
      />
      {#if channel.private && autoJoin}
        <Notice kind="warning" label={chunter.string.PrivateChannelNewEmployeesWarning} wrap />
      {/if}
    </div>
    <div data-id="channel-guest-auto-join-toggle">
      <ToggleWithLabel
        label={chunter.string.AddGuests}
        description={chunter.string.AddGuestsDescr}
        align={'top'}
        strong
        disabled={readonly}
        on={autoJoinForRoles.includes(AccountRole.Guest)}
        on:change={(ev) => {
          setGuestAutoJoin(ev.detail)
        }}
      />
    </div>
  </div>
  {#if canArchive}
    <Button
      label={chunter.string.ArchiveChannel}
      justify={'left'}
      size={'x-large'}
      on:click={(evt) => {
        if (!canArchive) return
        ArchiveChannel(channel, evt, { afterArchive: () => dispatch('close') })
      }}
    />
  {/if}
{/if}
