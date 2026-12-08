<!--
//
// Copyright © 2022-2025 Hardcore Engineering Inc.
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
  import core, {
    AccountRole,
    getCurrentAccount,
    hasAccountRole,
    notEmpty,
    readOnlyGuestAccountUuid,
    setWorkspaceGuestAutoJoinRoles,
    type AccountUuid,
    type Class,
    type Ref,
    type Role,
    type RolesAssignment,
    type Space,
    computeSpaceMembers,
    supportsUserGroups,
    type UserGroup
  } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import presentation, { createQuery, getClient } from '@hcengineering/presentation'
  import setting from '@hcengineering/setting'
  import { DropdownLabels, FormGroup, FormRow, Label, StateTag, StateType, Toggle } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { createEventDispatcher, onMount } from 'svelte'

  import contact from '../../plugin'
  import { employeeRefByAccountUuidStore, getAccountClient, getAnonymousRefs } from '../../utils'
  import AccountArrayEditor from '../AccountArrayEditor.svelte'

  /**
   * Shared people/access/joining/roles sections of the space create/edit dialogs.
   * Place it inside a presentation `Card`; data, validation and saving stay with the dialog.
   * Plugin specific rows (type, name, icon, …) go to the default slot and are rendered
   * in the leading group, before Owners and Members.
   * Optional settings (`autoJoin`, `autoJoinForRoles`, `restricted`) are shown only when bound.
   */

  export let owners: AccountUuid[]
  export let members: AccountUuid[]
  export let isPrivate: boolean
  export let autoJoin: boolean | undefined = undefined
  export let autoJoinForRoles: AccountRole[] | undefined = undefined
  export let restricted: boolean | undefined = undefined
  export let roles: Array<Pick<Role, '_id' | 'name'>> = []
  export let rolesAssignment: RolesAssignment | undefined = undefined
  /**
   * The edited space, undefined on create. Enables user groups: members given by groups are shown apart and kept,
   * the members editor changes direct members only, and maintainers bind groups.
   */
  export let space: Space | undefined = undefined
  /** Class of the created space, enables user groups on create. An edited `space` uses its own class. */
  export let spaceClass: Ref<Class<Space>> | undefined = undefined
  /**
   * Direct members edited by the form, set when the space supports user groups. Bind it and save it with
   * `getSpaceMembersData` on create and `getSpaceMembersUpdate` on edit: `members` alone can not make a member
   * through a group a direct one.
   */
  export let directMembers: AccountUuid[] | undefined = undefined
  /** Groups bound to the space, edited with the rest of the form: bind and save it along with `directMembers`. */
  export let groups: Array<Ref<UserGroup>> | undefined = undefined

  export let readonly: boolean = false
  /** Overrides the default rule: a public space without members cannot be made private. */
  export let privateDisabled: boolean | undefined = undefined
  export let showAnonymousAccess: boolean = true
  export let ownersAllowGuests: boolean = false
  export let membersLabel: IntlString = core.string.Members

  export let privateToggleId: string | undefined = undefined
  export let autoJoinToggleId: string | undefined = undefined
  export let restrictedToggleId: string | undefined = undefined

  $: privateControlId = `${privateToggleId ?? 'space-private'}-input`
  const anonymousControlId = 'space-anonymous-access-input'
  $: restrictedControlId = `${restrictedToggleId ?? 'space-restricted'}-input`
  $: autoJoinControlId = `${autoJoinToggleId ?? 'space-auto-join'}-input`
  const guestAutoJoinControlId = 'space-guest-auto-join-input'

  const dispatch = createEventDispatcher<{ membersChange: AccountUuid[] }>()

  const currentAccount = getCurrentAccount()
  let workspaceAllowsAnonymous = false
  let workspaceInfoLoaded = false

  onMount(() => {
    if (!showAnonymousAccess) return
    getAccountClient()
      .getWorkspaceInfo()
      .then((info) => {
        workspaceAllowsAnonymous = info.allowReadOnlyGuest ?? false
      })
      .catch((err) => {
        Analytics.handleError(err as Error)
      })
      .finally(() => {
        workspaceInfoLoaded = true
      })
  })

  $: anonymousRefs = getAnonymousRefs($employeeRefByAccountUuidStore)
  $: ownersExcludeItems = getAnonymousRefs($employeeRefByAccountUuidStore, owners)
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const canManageGroups = hasAccountRole(currentAccount, AccountRole.Maintainer)
  $: groupsClass = space?._class ?? spaceClass
  $: supportsGroups = groupsClass !== undefined && supportsUserGroups(hierarchy, groupsClass)

  // Guests can not read groups: the query is empty for them and members stay a plain list.
  let allGroups: UserGroup[] = []
  const groupsQuery = createQuery()
  $: if (supportsGroups) {
    groupsQuery.query(core.class.UserGroup, {}, (result) => {
      allGroups = [...result].sort((left, right) => left.name.localeCompare(right.name))
    })
  } else {
    groupsQuery.unsubscribe()
    allGroups = []
  }
  $: if (supportsGroups && directMembers === undefined) {
    directMembers = [...(space?.directMembers ?? space?.members ?? members)]
  }
  $: if (supportsGroups && groups === undefined) {
    groups = [...(space?.groups ?? [])]
  }
  $: boundGroups = allGroups.filter((group) => groups?.includes(group._id) === true)
  $: groupItems = allGroups.map((group) => ({ id: group._id, label: group.name }))
  $: byGroups = new Set(boundGroups.flatMap((group) => group.members))
  // Members only through groups: not editable here, they follow the groups. `members` covers groups the user can
  // not read (guests), `byGroups` the groups just bound in the form.
  $: groupOnlyMembers =
    directMembers === undefined
      ? []
      : Array.from(new Set([...members, ...byGroups])).filter(
          (m) => m !== readOnlyGuestAccountUuid && directMembers?.includes(m) !== true
        )

  /** Changes the bound groups in the form; `members` shows the result, the dialog saves it. */
  function setGroups (selected: Array<Ref<UserGroup>>): void {
    groups = selected
    const selectedGroups = allGroups.filter((group) => selected.includes(group._id))
    setMembers(computeSpaceMembers(directMembers ?? [], selectedGroups))
  }

  $: visibleMembers = (directMembers ?? members).filter((m) => m !== readOnlyGuestAccountUuid)
  $: membersPersons = visibleMembers.map((m) => $employeeRefByAccountUuidStore.get(m)).filter(notEmpty)

  $: isPrivateDisabled = readonly || (privateDisabled ?? (!isPrivate && members.length === 0))

  $: anonymousAccess = members.includes(readOnlyGuestAccountUuid)
  $: canManageAnonymousAccess =
    hasAccountRole(currentAccount, AccountRole.Owner) || owners.includes(currentAccount.uuid)
  // A leftover anonymous member can still be removed when the workspace switch is off.
  $: anonymousDisabled =
    readonly || !canManageAnonymousAccess || !workspaceInfoLoaded || (!workspaceAllowsAnonymous && !anonymousAccess)
  $: workspaceAnonymousOff = workspaceInfoLoaded && !workspaceAllowsAnonymous
  // When the workspace switch is off, that is the only thing worth saying in the tooltip.
  $: anonymousDescription = workspaceAnonymousOff
    ? contact.string.AnonymousGuestAccessWorkspaceOffNote
    : contact.string.AnonymousGuestAccessDescr
  $: anonymousNote =
    !workspaceAnonymousOff && !canManageAnonymousAccess ? contact.string.AnonymousGuestAccessOwnerOnlyNote : undefined

  $: guestAutoJoin = autoJoinForRoles?.includes(AccountRole.Guest) ?? false
  $: showMembership = autoJoin !== undefined || autoJoinForRoles !== undefined

  function removeFromRoles (removed: Set<AccountUuid>): void {
    if (removed.size === 0 || rolesAssignment === undefined) return
    for (const [key, value] of Object.entries(rolesAssignment)) {
      rolesAssignment[key as Ref<Role>] = value != null ? value.filter((m) => !removed.has(m)) : undefined
    }
  }

  function setMembers (newMembers: AccountUuid[]): void {
    const newMembersSet = new Set(newMembers)
    removeFromRoles(new Set(members.filter((m) => !newMembersSet.has(m))))
    members = newMembers
    dispatch('membersChange', newMembers)
  }

  function handleOwnersChanged (newOwners: AccountUuid[]): void {
    owners = newOwners
    members = Array.from(new Set([...members, ...newOwners]))
    if (directMembers !== undefined) directMembers = Array.from(new Set([...directMembers, ...newOwners]))
  }

  /**
   * Sets direct members; members given by groups stay members, also when they stop being direct ones.
   * Groups give no roles: an account that is no longer a direct member leaves the roles, as the server does.
   */
  function setDirectMembers (newDirect: AccountUuid[]): void {
    const next = new Set(newDirect)
    removeFromRoles(new Set((directMembers ?? []).filter((m) => !next.has(m))))
    directMembers = newDirect
    setMembers(computeSpaceMembers(newDirect, boundGroups))
  }

  function handleMembersChanged (newVisibleMembers: AccountUuid[]): void {
    if (directMembers !== undefined) {
      setDirectMembers(anonymousAccess ? [...newVisibleMembers, readOnlyGuestAccountUuid] : newVisibleMembers)
      return
    }
    setMembers(anonymousAccess ? [...newVisibleMembers, readOnlyGuestAccountUuid] : newVisibleMembers)
  }

  function setAnonymousAccess (enabled: boolean): void {
    if (anonymousDisabled || enabled === anonymousAccess) return
    const toggle = (list: AccountUuid[]): AccountUuid[] =>
      enabled ? [...list, readOnlyGuestAccountUuid] : list.filter((m) => m !== readOnlyGuestAccountUuid)
    if (directMembers !== undefined) {
      setDirectMembers(toggle(directMembers))
      return
    }
    setMembers(toggle(members))
  }

  function setGuestAutoJoin (enabled: boolean): void {
    autoJoinForRoles = setWorkspaceGuestAutoJoinRoles(autoJoinForRoles ?? [], enabled)
  }

  function handleRoleAssignmentChanged (roleId: Ref<Role>, newMembers: AccountUuid[]): void {
    rolesAssignment = { ...(rolesAssignment ?? {}), [roleId]: newMembers }
  }
</script>

<FormGroup dataId={'space-settings-general'}>
  <slot />

  <FormRow label={core.string.Owners}>
    <AccountArrayEditor
      value={owners}
      excludeItems={ownersExcludeItems}
      label={core.string.Owners}
      allowGuests={ownersAllowGuests}
      onChange={handleOwnersChanged}
      {readonly}
      kind={'regular'}
      size={'large'}
    />
  </FormRow>

  <FormRow label={membersLabel}>
    <AccountArrayEditor
      value={visibleMembers}
      excludeItems={anonymousRefs}
      label={membersLabel}
      allowGuests
      withSelectAll
      onChange={handleMembersChanged}
      {readonly}
      kind={'regular'}
      size={'large'}
    />
  </FormRow>

  {#if supportsGroups && (canManageGroups || boundGroups.length > 0)}
    <FormRow label={core.string.UserGroups}>
      <DropdownLabels
        icon={setting.icon.UserGroups}
        justify={'left'}
        items={groupItems}
        multiselect
        selected={groups ?? []}
        label={core.string.UserGroups}
        kind={'regular'}
        size={'large'}
        disabled={readonly || !canManageGroups}
        dataId={'space-settings-groups'}
        on:selected={(event) => {
          setGroups(event.detail ?? [])
        }}
      >
        <svelte:fragment slot="content" let:selected>
          {@const count = Array.isArray(selected) ? selected.length : 0}
          <Label label={count > 0 ? core.string.NumberUserGroups : core.string.UserGroups} params={{ count }} />
        </svelte:fragment>
      </DropdownLabels>
    </FormRow>
  {/if}

  {#if groupOnlyMembers.length > 0}
    <FormRow label={contact.string.MembersThroughGroups}>
      <AccountArrayEditor
        value={groupOnlyMembers}
        label={contact.string.MembersThroughGroups}
        allowGuests
        onChange={undefined}
        readonly
        kind={'regular'}
        size={'large'}
      />
    </FormRow>
  {/if}
</FormGroup>

<FormGroup label={contact.string.SpaceAccessGroup} dataId={'space-settings-access'}>
  <FormRow
    label={presentation.string.MakePrivate}
    description={presentation.string.MakePrivateDescription}
    disabled={isPrivateDisabled}
    clickableLabel
    controlId={privateControlId}
  >
    <Toggle
      id={privateToggleId}
      inputId={privateControlId}
      ariaLabelledBy={`${privateControlId}-label`}
      ariaDescribedBy={`${privateControlId}-description`}
      bind:on={isPrivate}
      disabled={isPrivateDisabled}
    />
  </FormRow>

  {#if showAnonymousAccess}
    <FormRow
      label={contact.string.AnonymousGuestAccess}
      description={anonymousDescription}
      note={anonymousNote}
      disabled={anonymousDisabled}
      clickableLabel
      controlId={anonymousControlId}
      dataId={'space-anonymous-access'}
    >
      <svelte:fragment slot="badge">
        {#if anonymousAccess}
          <StateTag type={StateType.Positive} label={contact.string.PublicBadge} />
        {/if}
      </svelte:fragment>
      <Toggle
        inputId={anonymousControlId}
        ariaLabelledBy={`${anonymousControlId}-label`}
        ariaDescribedBy={`${anonymousControlId}-description`}
        on={anonymousAccess}
        disabled={anonymousDisabled}
        on:change={(ev) => {
          setAnonymousAccess(ev.detail)
        }}
      />
    </FormRow>
  {/if}

  {#if restricted !== undefined}
    <FormRow
      label={core.string.RBAC}
      description={core.string.RBACDescr}
      disabled={readonly}
      clickableLabel
      controlId={restrictedControlId}
    >
      <Toggle
        id={restrictedToggleId}
        inputId={restrictedControlId}
        ariaLabelledBy={`${restrictedControlId}-label`}
        ariaDescribedBy={`${restrictedControlId}-description`}
        bind:on={restricted}
        disabled={readonly}
      />
    </FormRow>
  {/if}
</FormGroup>

{#if showMembership}
  <FormGroup label={contact.string.SpaceMembershipGroup} dataId={'space-settings-membership'}>
    {#if autoJoin !== undefined}
      <FormRow
        label={core.string.AutoJoin}
        description={core.string.AutoJoinDescr}
        disabled={readonly}
        clickableLabel
        controlId={autoJoinControlId}
      >
        <Toggle
          id={autoJoinToggleId}
          inputId={autoJoinControlId}
          ariaLabelledBy={`${autoJoinControlId}-label`}
          ariaDescribedBy={`${autoJoinControlId}-description`}
          bind:on={autoJoin}
          disabled={readonly}
        />
      </FormRow>
    {/if}

    {#if autoJoinForRoles !== undefined}
      <FormRow
        label={core.string.AutoJoinGuests}
        description={core.string.AutoJoinGuestsDescr}
        disabled={readonly}
        clickableLabel
        controlId={guestAutoJoinControlId}
      >
        <Toggle
          inputId={guestAutoJoinControlId}
          ariaLabelledBy={`${guestAutoJoinControlId}-label`}
          ariaDescribedBy={`${guestAutoJoinControlId}-description`}
          on={guestAutoJoin}
          disabled={readonly}
          on:change={(ev) => {
            setGuestAutoJoin(ev.detail)
          }}
        />
      </FormRow>
    {/if}
  </FormGroup>
{/if}

{#if roles.length > 0}
  <FormGroup label={core.string.Roles} dataId={'space-settings-roles'}>
    {#each roles as role (role._id)}
      <FormRow label={view.string.RoleLabel} labelParams={{ role: role.name }}>
        <AccountArrayEditor
          value={rolesAssignment?.[role._id] ?? []}
          label={membersLabel}
          includeItems={membersPersons}
          readonly={readonly || membersPersons.length === 0}
          onChange={(refs) => {
            handleRoleAssignmentChanged(role._id, refs)
          }}
          kind={'regular'}
          size={'large'}
        />
      </FormRow>
    {/each}
  </FormGroup>
{/if}

<slot name="groups" />
