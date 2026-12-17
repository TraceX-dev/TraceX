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
  import core, { type Ref, type UserGroup } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import setting from '@hcengineering/setting'
  import { type ButtonKind, type ButtonSize, DropdownLabels, type DropdownTextItem, Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  /** Selects user groups of the workspace. Guests can not read groups: the list is empty for them. */
  export let selected: Array<Ref<UserGroup>>
  export let disabled: boolean = false
  export let kind: ButtonKind = 'regular'
  export let size: ButtonSize = 'large'
  export let dataId: string | undefined = undefined

  const dispatch = createEventDispatcher<{ change: Array<Ref<UserGroup>> }>()

  let items: DropdownTextItem[] = []
  const groupsQuery = createQuery()
  groupsQuery.query(core.class.UserGroup, {}, (result) => {
    items = result
      .map((group) => ({ id: group._id, label: group.name }))
      .sort((left, right) => left.label.localeCompare(right.label))
  })
</script>

<!-- The popup changes the passed array in place, so it gets a copy. -->
<DropdownLabels
  icon={setting.icon.UserGroups}
  justify={'left'}
  {items}
  multiselect
  selected={[...selected]}
  label={core.string.UserGroups}
  {kind}
  {size}
  {disabled}
  {dataId}
  on:selected={(event) => {
    dispatch('change', [...(event.detail ?? [])])
  }}
>
  <svelte:fragment slot="content" let:selected={current}>
    {@const count = Array.isArray(current) ? current.length : 0}
    <Label label={count > 0 ? core.string.NumberUserGroups : core.string.UserGroups} params={{ count }} />
  </svelte:fragment>
</DropdownLabels>
