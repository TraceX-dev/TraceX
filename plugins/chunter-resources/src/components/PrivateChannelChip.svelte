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
  import { Channel } from '@hcengineering/chunter'
  import contact from '@hcengineering/contact'
  import { employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import { Label, tooltip } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  import chunter from '../plugin'
  import Lock from './icons/Lock.svelte'

  export let channel: Channel
  export let clickable: boolean = false

  const dispatch = createEventDispatcher()

  // Counted as in the members list of the channel panel.
  $: count = channel.members.filter((account) => $employeeRefByAccountUuidStore.has(account)).length
</script>

<button
  class="private-chip"
  class:clickable
  disabled={!clickable}
  data-id="channel-private-chip"
  use:tooltip={clickable ? { label: chunter.string.Settings } : undefined}
  on:click|stopPropagation={() => dispatch('click')}
>
  <Lock size={'x-small'} />
  <span class="overflow-label">
    <Label label={chunter.string.Private} />{' · '}<Label label={contact.string.NumberMembers} params={{ count }} />
  </span>
</button>

<style lang="scss">
  .private-chip {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--spacing-0_75);
    padding: 0 var(--spacing-1);
    height: var(--global-extra-small-Size);
    font-size: 0.8125rem;
    color: var(--global-secondary-TextColor);
    background-color: var(--global-ui-BackgroundColor);
    border: 1px solid var(--global-subtle-ui-BorderColor);
    border-radius: var(--small-BorderRadius);
    outline: none;
    cursor: default;

    &.clickable {
      cursor: pointer;

      &:hover {
        color: var(--global-primary-TextColor);
        background-color: var(--global-ui-hover-BackgroundColor);
      }
      &:focus-visible {
        border-color: var(--global-focus-BorderColor);
      }
    }
  }
</style>
