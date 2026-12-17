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
  import core, {
    type AnyAttribute,
    type Class,
    type Doc,
    type FormulaType,
    type FormulaValue,
    type Ref,
    type Type,
    compileFieldFormula,
    compileFieldFormulas,
    compileIdentifierFormat,
    formulaType
  } from '@hcengineering/core'
  import { getEmbeddedLabel, translate } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { ButtonIcon, DropdownLabelsIntl, EditBox, IconInfo, Label, Toggle, themeStore } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import {
    displayFieldFormula,
    displayIdentifierTemplate,
    fieldReference,
    isCounterReference,
    makeFieldLabels,
    resolveFieldFormula,
    resolveIdentifierTemplate
  } from '../field-expression-labels'
  import setting from '../plugin'

  export let owner: Ref<Class<Doc>>
  export let attribute: AnyAttribute | undefined = undefined
  export let fieldType: Type<unknown> | undefined = undefined
  export let identifier = false
  export let disabled = false
  export let fixed = false
  export let enabled = false
  export let formula = ''
  export let template = 'ID-{counter}'
  export let groupBy: string[] = []
  export let valid = true

  interface Preview {
    dependencies: string[]
    evaluate: (read: (name: string) => FormulaValue | undefined) => FormulaValue | undefined
    source: string
  }

  const hierarchy = getClient().getHierarchy()
  const initialSource = identifier ? template : formula
  const displaySource = identifier ? displayIdentifierTemplate : displayFieldFormula
  const resolveSource = identifier ? resolveIdentifierTemplate : resolveFieldFormula
  let draft: string | undefined
  let labels: Map<string, string> | undefined
  let labelRequest = 0
  let samples: Record<string, string> = {}
  let error: string | undefined

  $: fields = hierarchy.getAllAttributes(owner)
  $: selectFields = [...fields.values()]
    .filter((input) => input._id !== attribute?._id && input.name !== '_class' && formulaType(input.type) !== undefined)
    .flatMap((input) => {
      const title = labels?.get(input.name)
      return title === undefined ? [] : [{ id: input.name, label: getEmbeddedLabel(title) }]
    })
  $: seriesFields = [{ id: '_class', label: setting.string.CardType }, ...selectFields]
  $: if (enabled) void loadLabels(fields, $themeStore.language)
  $: display = draft ?? (labels === undefined ? '' : displaySource(initialSource, labels))
  $: resultType = fieldType === undefined || fieldType._class === core.class.EnumOf ? undefined : formulaType(fieldType)
  $: preview = configure(enabled, identifier, display, labels, groupBy, resultType, fields, attribute)
  $: if (preview !== undefined) {
    if (identifier) template = preview.source
    else formula = preview.source
  }
  $: valid = !enabled || preview !== undefined
  $: result = preview?.evaluate((name) => sampleValue(name, samples, fields))

  onDestroy(() => {
    labelRequest++
  })

  async function loadLabels (fields: Map<string, AnyAttribute>, language: string | undefined): Promise<void> {
    const request = ++labelRequest
    const previous = labels
    labels = undefined
    const inputs = [...fields.values()].filter((attr) => formulaType(attr.type) !== undefined)
    const translated = await Promise.all(
      inputs.map(async (attr) => [attr.name, await translate(attr.label, {}, language, true)] as const)
    )
    if (request !== labelRequest) return
    const resolved = makeFieldLabels(new Map(translated), identifier ? isCounterReference : undefined)
    if (draft !== undefined && previous !== undefined) {
      try {
        draft = displaySource(resolveSource(draft, previous), resolved)
      } catch {
        // Keep an incomplete draft available for editing.
      }
    }
    labels = resolved
  }

  function configure (
    enabled: boolean,
    identifier: boolean,
    display: string,
    labels: Map<string, string> | undefined,
    groupBy: string[],
    resultType: FormulaType | undefined,
    fields: Map<string, AnyAttribute>,
    attribute: AnyAttribute | undefined
  ): Preview | undefined {
    error = undefined
    if (!enabled || labels === undefined) return
    try {
      const source = resolveSource(display, labels)
      const getType = (name: string): FormulaType | undefined => {
        const attr = fields.get(name)
        return attr === undefined ? undefined : formulaType(attr.type)
      }
      if (identifier) {
        const dependencies = new Set<string>()
        const compiled = compileIdentifierFormat({ template: source, groupBy }, (name) => {
          if (name !== '_class') dependencies.add(name)
          return name === '_class' || getType(name) !== undefined
        })
        return { dependencies: [...dependencies], evaluate: (read) => compiled(read)?.render(1), source }
      }
      if (resultType === undefined) return
      if (attribute !== undefined) {
        const edited: AnyAttribute = { ...attribute, type: fieldType ?? attribute.type, formula: source }
        const attrs = new Map(fields)
        attrs.set(edited.name, edited)
        compileFieldFormulas(attrs)
      }
      const compiled = compileFieldFormula(source, getType, resultType)
      return { dependencies: [...compiled.dependencies], evaluate: compiled.evaluate, source }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function sampleValue (
    name: string,
    samples: Record<string, string>,
    fields: Map<string, AnyAttribute>
  ): FormulaValue | undefined {
    if (name === '_class') return owner
    const field = fields.get(name)
    if (field === undefined) return
    const sample = samples[name] ?? defaultSample(name, fields)
    if (sample.trim() === '') return
    switch (formulaType(field.type)) {
      case 'string':
        return sample
      case 'number':
        return Number.isFinite(Number(sample)) ? Number(sample) : undefined
      case 'boolean':
        return sample === 'true' ? true : sample === 'false' ? false : undefined
    }
  }

  function defaultSample (name: string, fields: Map<string, AnyAttribute>): string {
    const field = fields.get(name)
    if (field === undefined) return ''
    if (field.defaultValue != null) return String(field.defaultValue)
    switch (formulaType(field.type)) {
      case 'number':
        return '2'
      case 'boolean':
        return 'true'
      default:
        return 'ABC'
    }
  }

  function insert (name: string): void {
    const label = labels?.get(name)
    if (label !== undefined) draft = display + fieldReference(label)
  }
</script>

<span class="label"
  ><Label label={identifier ? setting.string.CompoundIdentifier : setting.string.CalculatedField} /></span
>
<Toggle bind:on={enabled} disabled={disabled || fixed} />
{#if enabled}
  <span class="label flex items-center gap-1">
    <Label label={identifier ? setting.string.IdentifierTemplate : setting.string.FieldFormula} />
    <ButtonIcon
      icon={IconInfo}
      size="extra-small"
      kind="tertiary"
      tooltip={{ label: identifier ? setting.string.IdentifierTemplateHint : setting.string.FieldFormulaHint }}
    />
  </span>
  <EditBox
    value={display}
    disabled={disabled || labels === undefined}
    on:value={(event) => {
      draft = String(event.detail ?? '')
    }}
    fullSize
  />
  {#if selectFields.length > 0}
    <span class="label"><Label label={setting.string.InsertField} /></span>
    <DropdownLabelsIntl
      label={setting.string.InsertField}
      items={selectFields}
      selected={undefined}
      on:selected={(event) => {
        if (typeof event.detail === 'string') insert(event.detail)
      }}
      disabled={disabled || labels === undefined}
    />
  {/if}
  {#if identifier}
    <span class="label"><Label label={setting.string.CounterGroupFields} /></span>
    <DropdownLabelsIntl
      label={setting.string.CounterGroupFields}
      items={seriesFields}
      multiselect={true}
      bind:selected={groupBy}
      disabled={disabled || labels === undefined}
    />
  {/if}
  {#if error !== undefined}
    <span class="label"><Label label={setting.string.InvalidFieldExpression} /></span>
    <span>{error}</span>
  {:else if preview !== undefined}
    {#each preview.dependencies as name (name)}
      {@const input = fields.get(name)}
      {@const title = labels?.get(name)}
      {#if input !== undefined}
        <span class="label"><Label label={title === undefined ? input.label : getEmbeddedLabel(title)} /></span>
        <EditBox
          value={samples[name] ?? defaultSample(name, fields)}
          on:value={(event) => {
            samples = { ...samples, [name]: String(event.detail ?? '') }
          }}
          fullSize
        />
      {/if}
    {/each}
    <span class="label"><Label label={setting.string.FieldValuePreview} /></span>
    <span>{result === undefined ? '—' : String(result)}</span>
  {/if}
{/if}
