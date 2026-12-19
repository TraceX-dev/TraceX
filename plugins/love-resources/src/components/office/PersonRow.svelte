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
  import { startConversationAction } from '@hcengineering/chunter-resources'
  import contact, { getName, type Employee } from '@hcengineering/contact'
  import { Avatar } from '@hcengineering/contact-resources'
  import { type IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { ButtonIcon, Label } from '@hcengineering/ui'

  import { canStartCalls } from '../../invites'
  import { callPersons } from '../../meetings'
  import { type PersonState } from '../../office'
  import love from '../../plugin'

  export let employee: Employee
  export let state: PersonState
  // Where the person is, when the meeting is visible to the current user: a shared room or the purpose of a meeting
  export let roomName: string | undefined = undefined
  export let meetingTitle: string | undefined = undefined
  export let isMe: boolean = false
  // In the navigator the row is narrow: actions are shown on hover or keyboard focus only
  export let compact: boolean = false

  const hierarchy = getClient().getHierarchy()
  const canCall = canStartCalls()

  $: name = getName(hierarchy, employee)

  let statusLabel: IntlString | undefined
  $: statusLabel =
    state === 'busy' && meetingTitle === undefined && roomName === undefined
      ? love.string.InACall
      : state === 'dnd'
        ? love.string.DND
        : undefined
</script>

<div class="row flex-row-center flex-gap-2" class:offline={state === 'offline'} class:compact>
  <Avatar person={employee} name={employee.name} size={'x-small'} showStatus />
  <div class="flex-col flex-grow min-w-0">
    <span class="name overflow-label">{name}</span>
    {#if state === 'busy' && roomName !== undefined}
      <span class="status busy overflow-label"><Label label={love.string.InRoom} params={{ name: roomName }} /></span>
    {:else if state === 'busy' && meetingTitle !== undefined}
      <span class="status busy overflow-label">{meetingTitle}</span>
    {:else if statusLabel !== undefined}
      <span class="status overflow-label" class:busy={state === 'busy'} class:dnd={state === 'dnd'}>
        <Label label={statusLabel} />
      </span>
    {/if}
  </div>
  {#if !isMe}
    <div class="actions flex-row-center flex-no-shrink">
      <ButtonIcon
        icon={contact.icon.Chat}
        kind={'tertiary'}
        size={'small'}
        tooltip={{ label: love.string.Message }}
        on:click={() => {
          void startConversationAction(employee)
        }}
      />
      {#if canCall && state === 'available'}
        <ButtonIcon
          icon={contact.icon.Phone}
          kind={'tertiary'}
          size={'small'}
          tooltip={{ label: love.string.Call }}
          on:click={() => {
            void callPersons([employee._id])
          }}
        />
      {/if}
    </div>
  {/if}
</div>

<style lang="scss">
  .row {
    padding: var(--spacing-0_5) 0;
    min-height: 2.25rem;

    &.offline {
      opacity: 0.6;
    }
    &.compact {
      padding: 0 var(--spacing-0_5);
      border-radius: var(--small-BorderRadius);

      .actions {
        display: none;
      }
      &:hover,
      &:focus-within {
        background-color: var(--theme-button-hovered);

        .actions {
          display: flex;
        }
      }
    }
  }
  .name {
    color: var(--theme-caption-color);
  }
  .status {
    font-size: 0.75rem;
    color: var(--theme-dark-color);

    &.busy {
      color: var(--theme-state-positive-color);
    }
    &.dnd {
      color: var(--theme-error-color);
    }
  }
</style>
