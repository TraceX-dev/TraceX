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
  import core, { type AnyAttribute, type Doc, type DocumentQuery, type EnumOf } from '@hcengineering/core'
  import { ArrOf } from '@hcengineering/model'
  import { getAttrEditor, getClient } from '@hcengineering/presentation'
  import ui, { Button, Component, DropdownLabelsIntl, type DropdownIntlItem, EditBox, Modal } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../plugin'

  type Operator = '$eq' | '$ne' | '$exists' | '$gt' | '$gte' | '$lt' | '$lte' | '$in'
  type Value = string | number | boolean | string[] | undefined

  export let fields: Array<Pick<AnyAttribute, 'name' | 'label' | 'type'>>
  export let value: DocumentQuery<Doc> | null | undefined = undefined

  const dispatch = createEventDispatcher<{ close: DocumentQuery<Doc> | null | undefined }>()
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const baseOperators: Array<DropdownIntlItem<Operator>> = [
    { id: '$eq', label: plugin.string.FilterIsEither },
    { id: '$ne', label: plugin.string.FilterIsNot },
    { id: '$exists', label: plugin.string.ValueIsSet }
  ]
  const numericOperators: Array<DropdownIntlItem<Operator>> = [
    { id: '$gt', label: plugin.string.FilterGreaterThan },
    { id: '$gte', label: plugin.string.FilterGreaterThanOrEqual },
    { id: '$lt', label: plugin.string.FilterLessThan },
    { id: '$lte', label: plugin.string.FilterLessThanOrEqual }
  ]
  const entries = Object.entries(value ?? {})
  const [initialField, selector] = entries.length === 1 ? entries[0] : []
  const clauses = selector != null && typeof selector === 'object' ? Object.entries(selector) : [['$eq', selector]]
  const [initialOperator, initialValue] = clauses.length === 1 ? clauses[0] : []
  let selected =
    initialOperator !== undefined && (initialOperator !== '$exists' || initialValue === true) ? initialField : undefined
  let operator = (initialOperator ?? '$eq') as Operator
  let expected: Value = initialValue

  $: field = fields.find((field) => field.name === selected)
  $: isNumber = field?.type._class === core.class.TypeNumber
  $: enumType = field?.type._class === core.class.EnumOf ? (field.type as EnumOf) : undefined
  $: operators = isNumber
    ? [...baseOperators, ...numericOperators]
    : enumType !== undefined
      ? [...baseOperators, { id: '$in' as const, label: plugin.string.FilterIsOneOf }]
      : baseOperators
  $: options = enumType !== undefined ? (client.getModel().findObject(enumType.of)?.enumValues ?? []) : []
  $: editorType = operator === '$in' && enumType !== undefined ? ArrOf(enumType) : field?.type
  $: editor = editorType !== undefined ? getAttrEditor(editorType, hierarchy) : undefined

  function isValid (
    expected: Value,
    allowed: string[],
    operator: Operator,
    type: AnyAttribute['type']['_class']
  ): boolean {
    if (operator === '$exists') return true
    if (operator === '$in') {
      return Array.isArray(expected) && expected.length > 0 && expected.every((item) => allowed.includes(item))
    }
    if (type === core.class.TypeNumber) return typeof expected === 'number' && Number.isFinite(expected)
    if (type === core.class.TypeBoolean) return typeof expected === 'boolean'
    return (
      typeof expected === 'string' &&
      expected.trim().length > 0 &&
      (type !== core.class.EnumOf || allowed.includes(expected))
    )
  }

  $: canSave =
    field !== undefined &&
    operators.some((item) => item.id === operator) &&
    isValid(expected, options, operator, field.type._class)

  function changeValue (value: Value): void {
    expected = value
  }

  function save (): void {
    if (!canSave || selected === undefined) return
    const rule: DocumentQuery<Doc> = {
      [selected]: operator === '$eq' ? expected : { [operator]: operator === '$exists' ? true : expected }
    }
    dispatch('close', rule)
  }
</script>

<Modal
  label={plugin.string.ShowWhen}
  type="type-popup"
  okLabel={plugin.string.Apply}
  okAction={save}
  {canSave}
  onCancel={() => dispatch('close')}
>
  <div class="flex-col flex-gap-2">
    <DropdownLabelsIntl
      label={core.string.Name}
      items={fields.map(({ name, label }) => ({ id: name, label }))}
      {selected}
      shouldUpdateUndefined={false}
      on:selected={(event) => {
        selected = event.detail
        operator = '$eq'
        expected = undefined
      }}
    />
    {#if field !== undefined}
      <DropdownLabelsIntl
        label={plugin.string.MatchCriteria}
        items={operators}
        selected={operator}
        on:selected={(event) => {
          if (event.detail !== operator && (event.detail === '$in' || operator === '$in')) expected = undefined
          operator = event.detail
        }}
      />
      {#if operator !== '$exists'}
        {#key field.name}
          {#if isNumber || field.type._class === core.class.TypeString}
            <EditBox
              format={isNumber ? 'number' : 'text'}
              value={typeof expected === 'number' || typeof expected === 'string' ? expected : undefined}
              placeholder={field.label}
              on:value={(event) => changeValue(event.detail)}
            />
          {:else if editor !== undefined}
            <Component
              is={editor}
              props={{
                type: editorType,
                label: field.label,
                value: expected,
                kind: 'regular',
                width: '100%',
                onChange: changeValue
              }}
            />
          {/if}
        {/key}
      {/if}
    {/if}
    {#if value != null}
      <Button label={ui.string.Remove} kind="ghost" on:click={() => dispatch('close', null)} />
    {/if}
  </div>
</Modal>
