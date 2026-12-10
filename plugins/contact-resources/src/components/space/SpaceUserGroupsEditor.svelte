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
  import core, {
    computeSpaceMembers,
    readOnlyGuestAccountUuid,
    reduceCalls,
    type Ref,
    type Space,
    type UserGroup
  } from '@hcengineering/core'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import setting from '@hcengineering/setting'
  import { type ButtonKind, type ButtonSize, showPopup } from '@hcengineering/ui'

  import UserGroupsSelector from './UserGroupsSelector.svelte'

  /** Edits user groups bound to an existing space, every change is saved at once. */
  export let space: Space
  export let readonly: boolean = false
  export let kind: ButtonKind = 'regular'
  export let size: ButtonSize = 'large'
  export let dataId: string | undefined = undefined

  const client = getClient()

  let selected: Array<Ref<UserGroup>> = []
  $: selected = [...(space.groups ?? [])]

  /** A private space without members could not be opened by anyone. */
  async function leavesWithoutMembers (groups: Array<Ref<UserGroup>>): Promise<boolean> {
    if (!space.private) return false
    const direct = (space.directMembers ?? space.members).filter((member) => member !== readOnlyGuestAccountUuid)
    if (direct.length > 0) return false
    const bound = groups.length > 0 ? await client.findAll(core.class.UserGroup, { _id: { $in: groups } }) : []
    return computeSpaceMembers(direct, bound).length === 0
  }

  // Saved one after another: quick changes in the popup must not overwrite each other.
  const save = reduceCalls(async (groups: Array<Ref<UserGroup>>): Promise<void> => {
    try {
      if (await leavesWithoutMembers(groups)) {
        selected = [...(space.groups ?? [])]
        showPopup(MessageBox, {
          label: core.string.UserGroups,
          message: setting.string.UserGroupChangeLeavesSpacesEmpty,
          params: { spaces: space.name },
          canSubmit: false
        })
        return
      }
      await client.updateDoc(space._class, space.space, space._id, { groups })
    } catch (err) {
      selected = [...(space.groups ?? [])]
      Analytics.handleError(err as Error)
    }
  })

  function handleChange (event: CustomEvent<Array<Ref<UserGroup>>>): void {
    if (readonly) return
    selected = event.detail
    void save(event.detail)
  }
</script>

<UserGroupsSelector {selected} disabled={readonly} {kind} {size} {dataId} on:change={handleChange} />
