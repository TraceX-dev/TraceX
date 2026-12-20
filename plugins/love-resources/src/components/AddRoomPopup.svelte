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
  import core, { type Data } from '@hcengineering/core'
  import { type Room, RoomAccess, RoomType } from '@hcengineering/love'
  import { Card, getClient } from '@hcengineering/presentation'
  import setting, { type OfficeSettings } from '@hcengineering/setting'
  import { EditBox, ModernButton } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  import love from '../plugin'

  const dispatch = createEventDispatcher()
  const client = getClient()

  let name = ''
  let type: RoomType = RoomType.Video

  async function createRoom (): Promise<void> {
    // Workspace defaults apply to video rooms only
    let defaultTranscription = false
    let defaultRecording = false
    if (type === RoomType.Video) {
      const officeSettings = await client.findAll<OfficeSettings>(setting.class.OfficeSettings, {})
      if (officeSettings.length > 0) {
        defaultTranscription = officeSettings[0].defaultStartWithTranscription ?? false
        defaultRecording = officeSettings[0].defaultStartWithRecording ?? false
      }
    }
    // The floor plan is not shown anymore, the position only defines how many places the room has
    const data: Data<Room> = {
      floor: love.ids.MainFloor,
      name: name.trim(),
      x: 0,
      y: 0,
      width: 4,
      height: 3,
      type,
      access: RoomAccess.Open,
      language: 'en',
      startWithTranscription: defaultTranscription,
      startWithRecording: defaultRecording,
      description: null
    }
    await client.createDoc(love.class.Room, core.space.Workspace, data)
  }
</script>

<Card
  label={love.string.NewRoom}
  okAction={createRoom}
  canSave={name.trim().length > 0}
  width={'small'}
  on:close={() => dispatch('close')}
>
  <EditBox placeholder={love.string.Room} bind:value={name} kind={'large-style'} autoFocus focusIndex={1} />
  <svelte:fragment slot="pool">
    <ModernButton
      label={love.string.MeetingRoom}
      size={'small'}
      pressed={type === RoomType.Video}
      on:click={() => (type = RoomType.Video)}
    />
    <ModernButton
      label={love.string.TeamRoom}
      size={'small'}
      pressed={type === RoomType.Audio}
      on:click={() => (type = RoomType.Audio)}
    />
  </svelte:fragment>
</Card>
