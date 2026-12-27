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
  import { Analytics } from '@hcengineering/analytics'
  import contact, { type Employee, formatName } from '@hcengineering/contact'
  import core, {
    type AccountUuid,
    type Ref,
    type Space,
    type UserGroup,
    type WorkspaceMemberInfo,
    AccountRole,
    isGuestRole,
    setWorkspaceGuestAutoJoinRoles,
    supportsUserGroups
  } from '@hcengineering/core'
  import { getMetadata } from '@hcengineering/platform'
  import presentation, { createQuery, getClient } from '@hcengineering/presentation'
  import {
    Breadcrumb,
    ButtonIcon,
    Header,
    IconClose,
    Label,
    NavItem,
    Scroller,
    Separator,
    defineSeparators,
    twoPanelsSeparators
  } from '@hcengineering/ui'
  import { isManagerInvitedSpace } from '@hcengineering/view-resources'
  import workbench, {
    type Application,
    type ApplicationNavModel,
    createSpaceApplicationResolver
  } from '@hcengineering/workbench'

  import setting from '../plugin'
  import { SpaceGroupsWriter } from '../space-groups-writer'
  import {
    getSpaceOperationKey,
    isSpaceOperationPending,
    type SpaceOperation,
    type UserGroupsChange
  } from '../spaceAccessUtils'
  import { canChangeUserGroups } from '../userGroupGuard'
  import { getAccountClient } from '../utils'
  import GroupsAccessSettings from './access/GroupsAccessSettings.svelte'
  import MembersAccessSettings from './access/MembersAccessSettings.svelte'
  import SpacesAccessSettings from './access/SpacesAccessSettings.svelte'
  import GuestPermissionsSettings from './GuestPermissionsSettings.svelte'
  import SpaceRolesSettings from './Spaces.svelte'

  type Tab = 'spaces' | 'groups' | 'spaceRoles' | 'users' | 'guests' | 'anonymous'

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const accountClient = getAccountClient()
  const excludedSpaceClasses = new Set<string>([
    'board:class:Board',
    'chunter:class:DirectMessage',
    'lead:class:Funnel',
    'templates:class:TemplateCategory'
  ])
  const excludedSpaceIds = new Set<Ref<Space>>([core.space.Space])
  const excludedApplicationIds = getMetadata(workbench.metadata.ExcludedApplications) ?? []
  const applicationNavModels = client
    .getModel()
    .findAllSync<ApplicationNavModel>(workbench.class.ApplicationNavModel, {})

  let activeTab: Tab = 'users'
  let loadedSpaces: Space[] = []
  let spaces: Space[] = []
  let spacesLoading = true
  let employees: Employee[] = []
  let groups: UserGroup[] = []
  let groupsLoading = true
  let employeesLoading = true
  let workspaceMembers: WorkspaceMemberInfo[] = []
  let membersLoading = true
  let operationError = false
  let pendingSpaceOperations = new Set<string>()
  let pendingRoleUpdates = new Set<AccountUuid>()
  const workspaceApplications = client.getModel().findAllSync<Application>(workbench.class.Application, {
    hidden: false,
    _id: { $nin: excludedApplicationIds }
  })
  $: spaceApplicationResolver = createSpaceApplicationResolver(hierarchy, workspaceApplications, applicationNavModels)

  const groupsWriter = new SpaceGroupsWriter(async (space, value) => {
    await client.updateDoc(space._class, space.space, space._id, { groups: value })
    return (await client.findOne(space._class, { _id: space._id }))?.modifiedOn
  }, refreshSpaces)

  function refreshSpaces (): void {
    spaces = groupsWriter.apply(loadedSpaces)
  }

  const spacesQuery = createQuery()
  spacesQuery.query(core.class.Space, { archived: false }, (result) => {
    spacesLoading = false
    loadedSpaces = [...result]
      .filter(
        (space) =>
          !hierarchy.isDerived(space._class, core.class.SystemSpace) &&
          !hierarchy.isDerived(space._class, contact.class.PersonSpace) &&
          !excludedSpaceClasses.has(space._class) &&
          !excludedSpaceIds.has(space._id)
      )
      .sort((left, right) => left.name.localeCompare(right.name))
    refreshSpaces()
  })

  const groupsQuery = createQuery()
  groupsQuery.query(core.class.UserGroup, {}, (result) => {
    groupsLoading = false
    groups = [...result]
  })

  const employeesQuery = createQuery()
  employeesQuery.query(contact.mixin.Employee, {}, (result) => {
    employeesLoading = false
    employees = [...result]
      .filter((employee) => employee.personUuid != null)
      .sort((left, right) => formatName(left.name).localeCompare(formatName(right.name)))
  })

  loadWorkspaceMembers().catch(handleOperationError)

  async function loadWorkspaceMembers (): Promise<void> {
    try {
      workspaceMembers = await accountClient.getWorkspaceMembers()
    } finally {
      membersLoading = false
    }
  }

  function handleOperationError (error: unknown): void {
    operationError = true
    Analytics.handleError(error as Error)
  }

  async function runSpaceOperation (
    space: Space,
    operation: SpaceOperation,
    update: () => Promise<void>
  ): Promise<boolean> {
    const key = getSpaceOperationKey(space, operation)
    if (pendingSpaceOperations.has(key)) return false

    operationError = false
    pendingSpaceOperations = new Set(pendingSpaceOperations).add(key)
    try {
      await update()
      return true
    } catch (error) {
      handleOperationError(error)
      spaces = [...spaces]
      return false
    } finally {
      pendingSpaceOperations = new Set([...pendingSpaceOperations].filter((candidate) => candidate !== key))
    }
  }

  async function changeRole (personUuid: AccountUuid, value: AccountRole): Promise<void> {
    if (pendingRoleUpdates.has(personUuid)) return

    operationError = false
    pendingRoleUpdates = new Set(pendingRoleUpdates).add(personUuid)
    try {
      await accountClient.updateWorkspaceRole(personUuid, value)
      workspaceMembers = workspaceMembers.map((member) =>
        member.person === personUuid ? { ...member, role: value } : member
      )

      const employee = employees.find((candidate) => candidate.personUuid === personUuid)
      if (employee !== undefined) {
        await client.update(employee, { role: isGuestRole(value) ? 'GUEST' : 'USER' })
      }
    } catch (error) {
      handleOperationError(error)
    } finally {
      pendingRoleUpdates = new Set([...pendingRoleUpdates].filter((candidate) => candidate !== personUuid))
    }
  }

  // The access table edits direct members; members given by groups follow the groups column.
  async function updateMembers (space: Space, members: AccountUuid[]): Promise<boolean> {
    // An owner removed from a private channel stops being its owner; the server keeps the last one.
    const removed = new Set((space.directMembers ?? space.members).filter((it) => !members.includes(it)))
    const kept = (space.owners ?? []).filter((it) => !removed.has(it))
    const owners =
      isManagerInvitedSpace(space) && kept.length > 0 && kept.length !== space.owners?.length ? kept : undefined
    return await runSpaceOperation(space, 'members', async () => {
      await client.updateDoc(space._class, space.space, space._id, {
        directMembers: members,
        ...(owners !== undefined ? { owners } : {})
      })
    })
  }

  async function writeGroups (space: Space, value: Array<Ref<UserGroup>>): Promise<boolean> {
    if (isSpaceOperationPending(pendingSpaceOperations, space, 'groups')) {
      try {
        await groupsWriter.request(space, value)
        return true
      } catch (error) {
        handleOperationError(error)
        return false
      }
    }
    return await runSpaceOperation(space, 'groups', async () => {
      await groupsWriter.request(space, value)
    })
  }

  async function updateGroups (space: Space, value: Array<Ref<UserGroup>>): Promise<boolean> {
    const change: UserGroupsChange = { groups, bindings: new Map([[space._id, value]]) }
    if (!canChangeUserGroups([space], change, core.string.UserGroups)) {
      refreshSpaces()
      return false
    }
    return await writeGroups(space, value)
  }

  // Binds a group to exactly the given spaces (from the User groups tab): adds it where missing, removes it elsewhere.
  async function updateGroupSpaces (group: UserGroup, spaceIds: Array<Ref<Space>>): Promise<void> {
    const target = new Set(spaceIds)
    const bindings = new Map<Ref<Space>, Array<Ref<UserGroup>>>()
    for (const space of spaces) {
      if (!supportsUserGroups(hierarchy, space._class)) continue
      const current = space.groups ?? []
      const has = current.includes(group._id)
      const wants = target.has(space._id)
      if (has === wants) continue
      bindings.set(space._id, wants ? [...current, group._id] : current.filter((id) => id !== group._id))
    }
    if (bindings.size === 0) return
    const changed = spaces.filter((space) => bindings.has(space._id))
    if (!canChangeUserGroups(changed, { groups, bindings }, core.string.UserGroups)) {
      refreshSpaces()
      return
    }
    await Promise.all(changed.map(async (space) => await writeGroups(space, bindings.get(space._id) ?? [])))
  }

  async function setAutoJoin (space: Space, value: boolean): Promise<void> {
    await runSpaceOperation(space, 'autojoin', async () => {
      await client.updateDoc(space._class, space.space, space._id, { autoJoin: value })
    })
  }

  async function setGuestAutoJoin (space: Space, value: boolean): Promise<void> {
    await runSpaceOperation(space, 'guest-autojoin', async () => {
      await client.updateDoc(space._class, space.space, space._id, {
        autoJoinForRoles: setWorkspaceGuestAutoJoinRoles(space.autoJoinForRoles, value)
      })
    })
  }

  defineSeparators('spaceAccessSettings', twoPanelsSeparators)
</script>

<div class="hulyComponent">
  <Header adaptive="disabled">
    <Breadcrumb icon={setting.icon.Members} label={setting.string.AccessControl} size="large" isCurrent />
  </Header>
  <div class="hulyComponent-content__container columns">
    <div class="hulyComponent-content__column navigation py-2">
      <Scroller shrink>
        <NavItem
          icon={setting.icon.Members}
          label={setting.string.Members}
          selected={activeTab === 'users'}
          on:click={() => {
            activeTab = 'users'
          }}
        />
        <NavItem
          icon={setting.icon.UserGroups}
          label={core.string.UserGroups}
          selected={activeTab === 'groups'}
          on:click={() => {
            activeTab = 'groups'
          }}
        />
        <NavItem
          icon={setting.icon.Views}
          label={setting.string.Spaces}
          selected={activeTab === 'spaces'}
          on:click={() => {
            activeTab = 'spaces'
          }}
        />
        <NavItem
          icon={setting.icon.Privacy}
          label={setting.string.SpaceRoles}
          selected={activeTab === 'spaceRoles'}
          on:click={() => {
            activeTab = 'spaceRoles'
          }}
        />
        <NavItem
          icon={contact.icon.Person}
          label={setting.string.GuestPermissionsTabGuest}
          selected={activeTab === 'guests'}
          on:click={() => {
            activeTab = 'guests'
          }}
        />
        <NavItem
          icon={contact.icon.Persona}
          label={setting.string.GuestPermissionsTabAnonymousGuest}
          selected={activeTab === 'anonymous'}
          on:click={() => {
            activeTab = 'anonymous'
          }}
        />
      </Scroller>
    </div>

    <Separator name="spaceAccessSettings" index={0} color="var(--theme-divider-color)" />

    <div class="hulyComponent-content__column content">
      {#if operationError}
        <div class="operationError" role="alert">
          <span><Label label={setting.string.IntegrationError} /></span>
          <ButtonIcon
            icon={IconClose}
            size="min"
            kind="tertiary"
            tooltip={{ label: presentation.string.Close }}
            on:click={() => {
              operationError = false
            }}
          />
        </div>
      {/if}
      {#if activeTab === 'users'}
        <MembersAccessSettings
          {employees}
          {workspaceMembers}
          {employeesLoading}
          {membersLoading}
          {pendingRoleUpdates}
          {changeRole}
          handleError={handleOperationError}
        />
      {:else if activeTab === 'spaces'}
        <SpacesAccessSettings
          {spaces}
          {spaceApplicationResolver}
          {employees}
          {spacesLoading}
          {employeesLoading}
          {pendingSpaceOperations}
          {groups}
          {updateMembers}
          {updateGroups}
          {setAutoJoin}
          {setGuestAutoJoin}
          handleError={handleOperationError}
        />
      {:else if activeTab === 'groups'}
        <GroupsAccessSettings
          {spaces}
          {spaceApplicationResolver}
          {groups}
          {groupsLoading}
          {pendingSpaceOperations}
          {updateGroupSpaces}
          handleError={handleOperationError}
        />
      {:else if activeTab === 'spaceRoles'}
        <div class="spaceRolesPanel">
          <SpaceRolesSettings embedded />
        </div>
      {:else}
        <div class="guestPermissionsPanel">
          <GuestPermissionsSettings embedded initialTab={activeTab === 'guests' ? 'guest' : 'anonymous'} />
        </div>
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  .operationError {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: var(--spacing-3);
    margin: var(--spacing-3) var(--spacing-4) 0;
    padding: var(--spacing-2) var(--spacing-3);
    border: 1px solid var(--theme-state-negative-color);
    border-radius: var(--border-radius-medium);
    background: var(--theme-state-negative-background-color);
    color: var(--theme-state-negative-color);
  }
  .guestPermissionsPanel {
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .spaceRolesPanel {
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .spaceRolesPanel :global(.hulyComponent),
  .guestPermissionsPanel :global(.hulyComponent) {
    height: 100%;
  }
</style>
