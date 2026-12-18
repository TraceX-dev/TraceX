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
  import contact, { type Employee } from '@hcengineering/contact'
  import { CombineAvatars, SelectUsersPopup } from '@hcengineering/contact-resources'
  import { type Ref } from '@hcengineering/core'
  import { MeetingStatus, RoomAccess } from '@hcengineering/love'
  import { Card } from '@hcengineering/presentation'
  import { Button, CheckBox, EditBox, IconAdd, Label, showPopup } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  import { startAdHocMeeting } from '../../meetings'
  import love from '../../plugin'
  import { meetings, myOffice } from '../../stores'

  const dispatch = createEventDispatcher()

  let title = ''
  let participants: Array<Ref<Employee>> = []
  let isPrivate = false

  // A room hosts one meeting at a time: while my office is busy, the dialog invites people to that meeting
  const current = $meetings.find(
    (it) =>
      it.attachedTo === $myOffice?._id && (it.status === MeetingStatus.Active || it.status === MeetingStatus.Pending)
  )
  if (current !== undefined) {
    title = current.title
  }

  // Nobody, the owner included, can start a meeting in an office that is set to "Do not disturb"
  $: locked = $myOffice === undefined || $myOffice.access === RoomAccess.DND

  function pickParticipants (): void {
    showPopup(
      SelectUsersPopup,
      {
        okLabel: love.string.Participants,
        selected: participants,
        skipCurrentAccount: true,
        skipInactive: true,
        showStatus: true
      },
      'top',
      (result?: Array<Ref<Employee>>) => {
        if (result != null) {
          participants = result
        }
      }
    )
  }

  async function start (): Promise<void> {
    await startAdHocMeeting(title.trim(), participants, isPrivate)
  }
</script>

<Card
  label={love.string.NewMeeting}
  okLabel={current !== undefined ? love.string.JoinMeeting : love.string.StartNow}
  okAction={start}
  canSave={title.trim().length > 0 && !locked}
  width={'small'}
  on:close={() => dispatch('close')}
>
  <EditBox
    placeholder={love.string.Purpose}
    bind:value={title}
    kind={'large-style'}
    disabled={current !== undefined}
    autoFocus
    focusIndex={1}
  />
  <svelte:fragment slot="pool">
    <Button icon={IconAdd} label={love.string.Participants} on:click={pickParticipants} />
    {#if participants.length > 0}
      <CombineAvatars _class={contact.mixin.Employee} items={participants} size={'x-small'} limit={5} />
    {/if}
    {#if current === undefined}
      <div class="flex-row-center flex-gap-2">
        <CheckBox bind:checked={isPrivate} kind={'primary'} />
        <Label label={love.string.PrivateMeeting} />
      </div>
    {/if}
    {#if $myOffice?.access === RoomAccess.DND}
      <span class="error-color"><Label label={love.string.DND} /></span>
    {/if}
  </svelte:fragment>
</Card>
