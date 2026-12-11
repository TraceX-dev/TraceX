<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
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
  import core, { type AnyAttribute } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { BooleanIcon, type ButtonKind, Component, Label } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { getBooleanLabel } from '../utils'

  export let value: boolean | null | undefined
  export let inline: boolean = false
  export let kind: ButtonKind = 'link'
  export let readonly = false
  export let attribute: AnyAttribute | undefined = undefined
  export let onChange: ((value: boolean | null) => void) | undefined = undefined

  $: editor =
    onChange !== undefined && !readonly && (attribute === undefined || attribute.type._class === core.class.TypeBoolean)
      ? getClient().getHierarchy().classHierarchyMixin(core.class.TypeBoolean, view.mixin.AttributeEditor)?.inlineEditor
      : undefined

  function changeValue (value: boolean | null | undefined): void {
    onChange?.(value ?? null)
  }
</script>

{#if editor !== undefined}
  <Component is={editor} props={{ value, onChange: changeValue, kind, justify: 'left' }} />
{:else}
  <div class="{inline ? 'inline-presenter' : 'flex-presenter'} yesno-container">
    <div class="icon small-gap"><BooleanIcon {value} /></div>
    <span><Label label={getBooleanLabel(value)} /></span>
  </div>
{/if}

<style lang="scss">
  .yesno-container {
    max-width: fit-content;
    user-select: none;
    -webkit-user-select: none;

    span {
      width: 1.6rem;
      white-space: nowrap;
      text-transform: capitalize;
      color: var(--theme-caption-color);
    }
  }
</style>
