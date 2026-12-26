<!--
//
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
//
-->
<script lang="ts">
  import { type Channel } from '@hcengineering/chunter'
  import { AccountArrayEditor, employeeRefByAccountUuidStore, getAnonymousRefs } from '@hcengineering/contact-resources'
  import core, { type AccountUuid } from '@hcengineering/core'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import { showPopup } from '@hcengineering/ui'
  import { permissions } from '@hcengineering/view-resources'

  import chunter from '../plugin'

  export let channel: Channel

  const client = getClient()

  // Mirrors SpaceSettingsMiddleware: managers of the channel and workspace maintainers change owners.
  $: readonly = channel.archived || !($permissions.canEditSpace(channel) || $permissions.canManageWorkspace)
  $: excludeItems = getAnonymousRefs($employeeRefByAccountUuidStore, channel.owners ?? [])

  // Remounts the editor to show the stored owners again after a rejected change.
  let revision = 0

  async function changeOwners (owners: AccountUuid[]): Promise<void> {
    if (readonly) return
    if (owners.length === 0) {
      revision++
      showPopup(MessageBox, {
        label: core.string.Owners,
        message: chunter.string.ChannelNeedsOwner,
        canSubmit: false
      })
      return
    }

    // An owner is always a member.
    const newMembers = owners.filter((it) => !channel.members.includes(it))
    try {
      await client.update(channel, {
        owners,
        ...(newMembers.length > 0 ? { $push: { members: { $each: newMembers, $position: 0 } } } : {})
      })
    } catch (err) {
      revision++
      throw err
    }
  }
</script>

{#key revision}
  <AccountArrayEditor
    value={channel.owners ?? []}
    label={core.string.Owners}
    {excludeItems}
    {readonly}
    kind={'link'}
    size={'medium'}
    width={'100%'}
    dataId={'channel-owners'}
    onChange={changeOwners}
  />
{/key}
