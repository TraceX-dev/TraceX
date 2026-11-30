<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import core, { AnyAttribute, Class, Doc, Ref } from '@hcengineering/core'
  import presentation, { Card, getAttributeEditor, getClient } from '@hcengineering/presentation'
  import { SelectedContext } from '@hcengineering/process'
  import { AnySvelteComponent, CheckBox, Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../../plugin'

  export let contextValue: SelectedContext
  export let attribute: AnyAttribute

  let required: boolean = contextValue.fallbackValue === undefined
  let value: any = contextValue.fallbackValue ?? null

  const dispatch = createEventDispatcher()
  const client = getClient()

  $: isInlineEditor =
    attribute?.type?._class === core.class.TypeString || attribute?.type?._class === core.class.TypeNumber

  function save (): void {
    dispatch('close', { value: required ? undefined : (value ?? null) })
  }

  function errorChange (e: CustomEvent<boolean>): void {
    required = e.detail
  }

  let editor: AnySvelteComponent | undefined

  function getBaseEditor (_class: Ref<Class<Doc>>, key: string): void {
    void getAttributeEditor(client, _class, key).then((p) => {
      editor = p
    })
  }

  function onChange (val: any | undefined): void {
    value = val ?? null
  }

  $: getBaseEditor(attribute.attributeOf, attribute.name)
</script>

<Card
  on:close
  width={'small'}
  label={plugin.string.FallbackValue}
  canSave
  okAction={save}
  okLabel={presentation.string.Save}
>
  <div class="flex-col flex-gap-3">
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div
      class="flex-between flex-gap-4 cursor-pointer"
      on:click={() => {
        required = !required
      }}
    >
      <div class="flex-col">
        <div class="label">
          <Label label={plugin.string.Required} />
        </div>
        <div class="text-sm content-dark-color">
          <Label label={plugin.string.FallbackValueError} />
        </div>
      </div>
      <!-- svelte-ignore a11y-click-events-have-key-events -->
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div on:click|stopPropagation>
        <CheckBox checked={required} on:value={errorChange} size={'medium'} kind={'primary'} />
      </div>
    </div>

    {#if !required && editor}
      <div class="flex-col flex-gap-1">
        <div class="text-sm content-dark-color">
          <Label label={attribute.label} />
        </div>
        <div class:inline-input={isInlineEditor}>
          <svelte:component
            this={editor}
            {attribute}
            label={attribute?.label}
            placeholder={attribute?.label}
            kind={isInlineEditor ? undefined : 'regular'}
            size={'medium'}
            width={'100%'}
            justify={'left'}
            showNavigate={false}
            autoFocus={isInlineEditor}
            type={attribute?.type}
            value={value ?? undefined}
            {onChange}
          />
        </div>
      </div>
    {/if}
  </div>
</Card>

<style lang="scss">
  .label {
    font-weight: 500;
    color: var(--theme-caption-color);
  }

  .inline-input {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 2rem;
    padding: 0.25rem 0.5rem;
    background-color: var(--theme-button-default);
    border: 1px solid var(--theme-button-border);
    border-radius: var(--small-BorderRadius);

    &:focus-within {
      border-color: var(--theme-editbox-focus-border);
    }
  }
</style>
