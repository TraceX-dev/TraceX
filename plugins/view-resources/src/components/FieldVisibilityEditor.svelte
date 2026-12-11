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
  import core, { type AnyAttribute, type Doc, type DocumentQuery } from '@hcengineering/core'
  import { Button, Label, showPopup } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../plugin'
  import FieldVisibilityPopup from './FieldVisibilityPopup.svelte'

  export let fields: Array<Pick<AnyAttribute, 'name' | 'label' | 'type'>>
  export let value: DocumentQuery<Doc> | null | undefined = undefined
  export let disabled = false

  const dispatch = createEventDispatcher<{ change: DocumentQuery<Doc> | null }>()
  const sourceTypes = new Set([core.class.TypeString, core.class.TypeNumber, core.class.TypeBoolean, core.class.EnumOf])

  function edit (): void {
    showPopup(
      FieldVisibilityPopup,
      { fields: available, value },
      undefined,
      (result: DocumentQuery<Doc> | null | undefined) => {
        if (result !== undefined) dispatch('change', result)
      }
    )
  }

  $: available = fields.filter((field) => sourceTypes.has(field.type._class))
  $: field = available.find((field) => Object.hasOwn(value ?? {}, field.name))
</script>

<Label label={plugin.string.ShowWhen} />
<Button
  label={field?.label ?? plugin.string.Filter}
  kind={value != null ? 'regular' : 'ghost'}
  disabled={disabled || (available.length === 0 && value == null)}
  on:click={edit}
/>
