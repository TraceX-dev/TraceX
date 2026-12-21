<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
  import { createEventDispatcher } from 'svelte'
  import {
    ExpandCollapse,
    IconChevronRight,
    Label,
    Modal,
    ModernEditbox,
    Notice,
    ToggleWithLabel
  } from '@hcengineering/ui'
  import { getClient } from '@hcengineering/presentation'
  import core, {
    AccountRole,
    getCurrentAccount,
    setWorkspaceGuestAutoJoinRoles,
    notEmpty,
    type Ref,
    type UserGroup
  } from '@hcengineering/core'
  import contact, { type Employee, getCurrentEmployee, type Person } from '@hcengineering/contact'
  import {
    employeeByIdStore,
    employeeRefByAccountUuidStore,
    getAnonymousRefs,
    IconAddMember,
    UserBoxList,
    UserGroupsSelector
  } from '@hcengineering/contact-resources'
  import { type IconProps } from '@hcengineering/view'
  import { permissions } from '@hcengineering/view-resources'

  import Lock from '../../icons/Lock.svelte'
  import ChannelFormLabel from '../../ChannelFormLabel.svelte'
  import ChannelIconEditor from '../../ChannelIconEditor.svelte'
  import ChannelAccessOption from './ChannelAccessOption.svelte'
  import chunter from '../../../plugin'
  import { openChannel } from '../../../navigation'

  const dispatch = createEventDispatcher()
  const client = getClient()
  const me = getCurrentEmployee()

  let isPrivate = false
  let channelName = ''
  let topic = ''
  let icon: IconProps['icon'] = undefined
  let color: IconProps['color'] = undefined
  let members: Array<Ref<Person>> = []
  let groups: Array<Ref<UserGroup>> = []
  let autoJoin = false
  let autoJoinForRoles: AccountRole[] = []
  let advancedShown = false

  $: excludedPersons = [me, ...getAnonymousRefs($employeeRefByAccountUuidStore)]
  $: guestAutoJoin = autoJoinForRoles.includes(AccountRole.Guest)
  $: canSave = channelName.trim().length > 0

  function normalizeAutoJoinForRoles (roles: AccountRole[]): AccountRole[] | undefined {
    return roles.length > 0 ? [...roles] : undefined
  }

  function setGuestAutoJoin (enabled: boolean): void {
    autoJoinForRoles = setWorkspaceGuestAutoJoinRoles(autoJoinForRoles, enabled)
  }

  async function save (): Promise<void> {
    const myAcc = getCurrentAccount().uuid
    const memberAccounts = members.map((it) => $employeeByIdStore.get(it as Ref<Employee>)?.personUuid).filter(notEmpty)
    const space = await client.findOne(contact.class.PersonSpace, { person: me }, { projection: { _id: 1 } })
    if (!space) return

    const channelId = await client.createDoc(chunter.class.Channel, core.space.Space, {
      name: channelName.trim(),
      description: '',
      private: isPrivate,
      archived: false,
      members: [myAcc, ...memberAccounts.filter((it) => it !== myAcc)],
      topic: topic.trim(),
      ...(icon !== undefined ? { icon, color } : {}),
      owners: [myAcc],
      autoJoin,
      autoJoinForRoles: normalizeAutoJoinForRoles(autoJoinForRoles),
      // The server adds members of the groups to the channel.
      ...(groups.length > 0 ? { groups } : {})
    })

    openChannel(channelId, chunter.class.Channel)
  }

  function handleCancel (): void {
    dispatch('close')
  }
</script>

<Modal
  label={chunter.string.NewChannel}
  type="type-popup"
  width="medium"
  padding="var(--spacing-3)"
  okLabel={chunter.string.CreateChannelButton}
  okAction={save}
  {canSave}
  onCancel={handleCancel}
  on:close
>
  <div class="channel-form">
    <div class="flex-col flex-gap-2" data-id="channel-name">
      <ChannelFormLabel label={chunter.string.NameAndIcon} />
      <div class="flex-row-center flex-gap-3">
        <ChannelIconEditor
          {icon}
          {color}
          {isPrivate}
          size={'large'}
          on:change={(ev) => {
            icon = ev.detail.icon
            color = ev.detail.color
          }}
        />
        <div class="flex-grow min-w-0">
          <ModernEditbox
            bind:value={channelName}
            label={chunter.string.EnterChannelName}
            kind="outline"
            size="large"
            width="100%"
            autoFocus
          />
        </div>
      </div>
    </div>
    <div class="flex-col flex-gap-2" data-id="channel-topic">
      <ChannelFormLabel label={chunter.string.Topic} optional />
      <ModernEditbox
        bind:value={topic}
        label={chunter.string.TopicPlaceholder}
        kind="outline"
        size="medium"
        width="100%"
      />
    </div>

    <div class="channel-form__divider" />

    <div class="flex-col flex-gap-2">
      <ChannelFormLabel label={chunter.string.Access} />
      <div class="channel-form__access">
        <ChannelAccessOption
          icon={chunter.icon.Hashtag}
          label={chunter.string.Public}
          description={chunter.string.PublicChannelDescr}
          selected={!isPrivate}
          dataId={'channel-access-public'}
          on:click={() => {
            isPrivate = false
          }}
        />
        <ChannelAccessOption
          icon={Lock}
          label={chunter.string.Private}
          description={chunter.string.PrivateChannelDescr}
          selected={isPrivate}
          dataId={'channel-access-private'}
          on:click={() => {
            isPrivate = true
          }}
        />
      </div>
    </div>

    <div class="flex-col flex-gap-2">
      <div class="flex-col flex-gap-1">
        {#if isPrivate}
          <ChannelFormLabel label={chunter.string.WhoWillBeInChannel} />
        {:else}
          <ChannelFormLabel label={chunter.string.AddRightAway} optional />
        {/if}
        <span class="text-sm content-dark-color">
          <Label label={isPrivate ? chunter.string.YouAreAlreadyAdded : chunter.string.OthersCanJoinLater} />
        </span>
      </div>
      <div class="flex-row-center flex-wrap flex-gap-2">
        <UserBoxList
          items={members}
          label={chunter.string.AddMembers}
          docQuery={{ _id: { $nin: excludedPersons } }}
          emptyIcon={IconAddMember}
          dimEmpty={false}
          kind={'regular'}
          size={'large'}
          justify={'left'}
          dataId={'channel-members'}
          on:update={(ev) => {
            members = ev.detail
          }}
        />
        {#if $permissions.canManageWorkspace}
          <UserGroupsSelector
            selected={groups}
            dataId={'channel-user-groups'}
            on:change={(ev) => {
              groups = ev.detail
            }}
          />
        {/if}
      </div>
    </div>

    <div class="flex-col flex-gap-2">
      <div data-id="channel-auto-join-toggle">
        <ToggleWithLabel
          label={chunter.string.AddNewEmployees}
          description={chunter.string.AddNewEmployeesDescr}
          align={'top'}
          strong
          bind:on={autoJoin}
        />
      </div>
      {#if isPrivate && autoJoin}
        <Notice kind="warning" label={chunter.string.PrivateChannelNewEmployeesWarning} wrap />
      {/if}
    </div>

    <div class="flex-col">
      <button
        class="channel-form__advanced"
        class:expanded={advancedShown}
        data-id="channel-advanced"
        on:click={() => {
          advancedShown = !advancedShown
        }}
      >
        <span class="channel-form__chevron"><IconChevronRight size={'small'} /></span>
        <Label label={chunter.string.Advanced} />
      </button>
      <ExpandCollapse isExpanded={advancedShown}>
        <div class="pt-3" data-id="channel-guest-auto-join-toggle">
          <ToggleWithLabel
            label={chunter.string.AddGuests}
            description={chunter.string.AddGuestsDescr}
            align={'top'}
            strong
            on={guestAutoJoin}
            on:change={(ev) => {
              setGuestAutoJoin(ev.detail)
            }}
          />
        </div>
      </ExpandCollapse>
    </div>
  </div>
</Modal>

<style lang="scss">
  .channel-form {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-2_5);

    &__chevron {
      display: flex;
      transition: transform 0.15s;
    }
    &__advanced.expanded &__chevron {
      transform: rotate(90deg);
    }
    &__divider {
      height: 1px;
      background-color: var(--global-ui-BorderColor);
    }
    &__access {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--spacing-1_5);
    }
    &__advanced {
      display: flex;
      align-self: flex-start;
      align-items: center;
      gap: var(--spacing-0_75);
      padding: 0;
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--global-accent-TextColor);
      background: none;
      border: none;
      outline: none;
      cursor: pointer;

      &:hover {
        text-decoration: underline;
      }
      &:focus-visible {
        outline: 2px solid var(--global-focus-BorderColor);
        outline-offset: 2px;
      }
    }
  }
</style>
