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
  import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'
  import { type ButtonKind, type LabelAndProps, LinkWrapper, tooltip } from '@hcengineering/ui'
  import StringEditor from './StringEditor.svelte'

  export let value: string | string[] | null | undefined
  export let accent: boolean = false
  export let oneLine: boolean = false
  export let label: IntlString = core.string.String
  export let kind: ButtonKind = 'link'
  export let readonly = false
  export let attribute: AnyAttribute | undefined = undefined
  export let onChange: ((value: string) => void) | undefined = undefined

  $: tooltipParams = getTooltip(value)

  function getTooltip (value: string | string[] | null | undefined): LabelAndProps | undefined {
    if (value == null) return
    let str = ''
    if (Array.isArray(value)) {
      str = value.reduce((acc, curr, i) => (acc += i === 0 ? curr : ` ${curr}`), '')
    } else {
      str = value
    }
    return {
      label: getEmbeddedLabel(str)
    }
  }
</script>

{#if onChange !== undefined && !readonly && !Array.isArray(value) && (attribute === undefined || attribute.type._class === core.class.TypeString)}
  <StringEditor {onChange} {label} placeholder={label} value={value ?? ''} {kind} justify="left" />
{:else}
  <span class={oneLine ? 'overflow-label' : 'lines-limit-2'} class:fs-bold={accent} use:tooltip={tooltipParams}>
    {#if Array.isArray(value)}
      {#each value as str, i}
        <span class:ml-1={i !== 0}><LinkWrapper text={str} /></span>
      {/each}
    {:else if value}
      <LinkWrapper text={value} />
    {/if}
  </span>
{/if}
