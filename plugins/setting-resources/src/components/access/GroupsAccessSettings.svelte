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
  import { AccountArrayEditor, employeeRefByAccountUuidStore, getAnonymousRefs } from '@hcengineering/contact-resources'
  import core, { type AccountUuid, type Ref, type Space, supportsUserGroups, type UserGroup } from '@hcengineering/core'
  import presentation, { getClient, MessageBox } from '@hcengineering/presentation'
  import {
    Button,
    ButtonIcon,
    DropdownLabels,
    type DropdownTextItemGroup,
    EditBox,
    IconAdd,
    IconDelete,
    Label,
    ListView,
    Loading,
    Scroller,
    SearchInput,
    SectionEmpty,
    SettingsCard,
    showPopup
  } from '@hcengineering/ui'
  import type { SpaceApplicationResolver } from '@hcengineering/workbench'

  import setting from '../../plugin'
  import CreateUserGroup from './CreateUserGroup.svelte'
  import type { UserGroupsChange } from '../../spaceAccessUtils'
  import { canChangeUserGroups } from '../../userGroupGuard'

  /** All spaces of the access page: used to show and warn about the spaces a group is bound to. */
  export let spaces: Space[]
  export let spaceApplicationResolver: SpaceApplicationResolver
  export let groups: UserGroup[]
  export let groupsLoading: boolean
  export let pendingSpaceOperations: Set<string>
  export let updateGroupSpaces: (group: UserGroup, spaces: Array<Ref<Space>>) => Promise<void>
  export let handleError: (error: unknown) => void

  const OTHER_APPLICATIONS = 'other'
  const client = getClient()
  const hierarchy = client.getHierarchy()

  // Only spaces whose class supports groups can be bound (the same ones the Spaces tab lets you edit).
  $: bindableSpaces = spaces.filter((space) => supportsUserGroups(hierarchy, space._class))
  $: spaceGroups = spaceApplicationResolver.group(bindableSpaces)
  $: spaceItems = spaceGroups.flatMap(({ application, spaces: applicationSpaces }) => {
    const group: DropdownTextItemGroup = {
      id: application?._id ?? OTHER_APPLICATIONS,
      label: application?.label ?? setting.string.OtherSpaces,
      icon: application?.icon
    }
    return applicationSpaces.map((space) => ({ id: space._id, label: space.name, group }))
  })
  $: groupsPending = [...pendingSpaceOperations].some((key) => key.endsWith(':groups'))
  // The anonymous guest can not be a group member (the server rejects it).
  $: anonymousRefs = getAnonymousRefs($employeeRefByAccountUuidStore)

  let search = ''

  function boundSpaces (group: Ref<UserGroup>): Space[] {
    return spaces.filter((space) => space.groups?.includes(group) === true)
  }

  function createGroup (): void {
    showPopup(CreateUserGroup, { handleError }, 'top')
  }

  async function rename (group: UserGroup, event: Event): Promise<void> {
    // A text EditBox forwards the DOM change event.
    const name = ((event.target as HTMLInputElement | null)?.value ?? '').trim()
    if (name === '' || name === group.name) return
    await client.update(group, { name }).catch(handleError)
  }

  async function updateMembers (group: UserGroup, members: AccountUuid[]): Promise<void> {
    const change: UserGroupsChange = {
      groups: groups.map((it) => (it._id === group._id ? { ...it, members } : it))
    }
    if (!canChangeUserGroups(spaces, change, core.string.UserGroup)) return
    await client.update(group, { members }).catch(handleError)
  }

  function remove (group: UserGroup): void {
    const change: UserGroupsChange = { groups: groups.filter((it) => it._id !== group._id) }
    if (!canChangeUserGroups(spaces, change, setting.string.DeleteUserGroup)) return
    showPopup(MessageBox, {
      label: setting.string.DeleteUserGroup,
      message: setting.string.DeleteUserGroupConfirm,
      params: { name: group.name, count: boundSpaces(group._id).length },
      dangerous: true,
      action: async () => {
        await client.remove(group).catch(handleError)
      }
    })
  }

  $: visibleGroups = groups
    .filter((group) => {
      const query = search.trim().toLowerCase()
      return query === '' || group.name.toLowerCase().includes(query)
    })
    .sort((left, right) => left.name.localeCompare(right.name))
</script>

<Scroller align={'center'} padding={'var(--spacing-4)'}>
  <div class="groupsContent">
    <SettingsCard label={core.string.UserGroups}>
      <p class="caption-color mt-0 mb-4"><Label label={setting.string.UserGroupsHint} /></p>
      <div class="flex-between flex-wrap flex-gap-2 mb-4">
        <SearchInput bind:value={search} width={'22rem'} placeholder={setting.string.SearchUserGroups} />
        <Button
          icon={IconAdd}
          label={presentation.string.Create}
          kind={'primary'}
          size={'medium'}
          on:click={createGroup}
        />
      </div>
      {#if groupsLoading}
        <Loading />
      {:else if visibleGroups.length === 0}
        <SectionEmpty
          icon={setting.icon.UserGroups}
          label={groups.length === 0 ? setting.string.NoUserGroups : presentation.string.NoResults}
        />
      {:else}
        <div class="groupsTable">
          <div class="groupRow caption-color text-sm">
            <span><Label label={core.string.Name} /></span>
            <span><Label label={core.string.Members} /></span>
            <span><Label label={setting.string.Spaces} /></span>
          </div>
          <ListView
            items={visibleGroups}
            count={visibleGroups.length}
            getKey={(index) => visibleGroups[index]._id}
            selection={-1}
            updateOnMouse={false}
            kind={'full-size'}
            noScroll
          >
            <svelte:fragment slot="item" let:item={index}>
              {@const group = visibleGroups[index]}
              {@const bound = boundSpaces(group._id)}
              <div class="groupRow" data-id={`user-group-${group.name}`}>
                <EditBox
                  value={group.name}
                  placeholder={core.string.Name}
                  on:change={(event) => rename(group, event)}
                />
                <AccountArrayEditor
                  value={group.members}
                  label={core.string.Members}
                  excludeItems={anonymousRefs}
                  kind={'link'}
                  size={'small'}
                  allowGuests
                  onChange={(refs) => updateMembers(group, refs)}
                />
                <div class="spacesCell" title={bound.map((space) => space.name).join(', ')}>
                  <DropdownLabels
                    icon={setting.icon.Views}
                    justify={'left'}
                    items={spaceItems}
                    multiselect
                    selectedFirst
                    syncSelected
                    selected={bound.map((space) => space._id)}
                    label={setting.string.Spaces}
                    placeholder={setting.string.SearchSpaces}
                    kind={'link'}
                    size={'small'}
                    disabled={groupsPending}
                    on:selected={(event) => {
                      updateGroupSpaces(group, event.detail ?? []).catch(handleError)
                    }}
                  >
                    <svelte:fragment slot="content" let:selected>
                      {@const count = Array.isArray(selected) ? selected.length : 0}
                      <Label
                        label={count > 0 ? setting.string.NumberSpaces : setting.string.Spaces}
                        params={{ count }}
                      />
                    </svelte:fragment>
                  </DropdownLabels>
                </div>
                <ButtonIcon
                  icon={IconDelete}
                  size={'small'}
                  kind={'tertiary'}
                  tooltip={{ label: setting.string.DeleteUserGroup }}
                  on:click={() => {
                    remove(group)
                  }}
                />
              </div>
            </svelte:fragment>
          </ListView>
        </div>
      {/if}
    </SettingsCard>
  </div>
</Scroller>

<style lang="scss">
  .groupsContent {
    width: min(100%, 76rem);
  }
  .groupRow {
    display: grid;
    grid-template-columns: minmax(8rem, 1.6fr) minmax(7.5rem, 1fr) minmax(7.5rem, 1fr) 2rem;
    min-width: 22.5rem;
    align-items: center;
    gap: var(--spacing-2);
    padding: var(--spacing-1) var(--spacing-2);
    min-height: 2.5rem;

    & > :global(*) {
      min-width: 0;
    }
  }
  .spacesCell {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  // A card narrower than the row scrolls the table instead of clipping it (the card hides its overflow).
  .groupsTable {
    overflow-x: auto;
  }
</style>
