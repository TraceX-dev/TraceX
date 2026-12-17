<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import card from '@hcengineering/card'
  import core, {
    AnyAttribute,
    Class,
    Data,
    Doc,
    generateId,
    IndexKind,
    PropertyType,
    Ref,
    Type
  } from '@hcengineering/core'
  import { Asset, getEmbeddedLabel } from '@hcengineering/platform'
  import presentation, { getClient } from '@hcengineering/presentation'
  import {
    AnyComponent,
    ButtonIcon,
    Component,
    DropdownLabelsIntl,
    EditBox,
    Label,
    Modal,
    ModernEditbox,
    showPopup,
    Toggle
  } from '@hcengineering/ui'
  import { DropdownIntlItem } from '@hcengineering/ui/src/types'
  import view from '@hcengineering/view'
  import { FieldVisibilityEditor, IconPicker } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'
  import setting from '../plugin'
  import { clearSettingsStore } from '../store'
  import GeneratedFieldEditor from './GeneratedFieldEditor.svelte'

  export let _class: Ref<Class<Doc>>
  export let isCard: boolean = false
  export let isPopup: boolean = false

  const dispatch = createEventDispatcher()

  function close (): void {
    if (isPopup) {
      dispatch('close')
    } else {
      clearSettingsStore()
    }
  }

  let name: string
  let description: string = ''
  let icon: Asset | undefined
  let type: Type<PropertyType> | undefined
  let index: IndexKind | undefined
  let defaultValue: any | undefined
  let extra: Record<string, any> = {}
  let is: AnyComponent | undefined
  let readonly: boolean = false
  let required: boolean = false
  let showInForm = false
  let showInCreate = false
  let visibleIf: AnyAttribute['visibleIf'] | null
  let formulaEnabled = false
  let compound = false
  let formula = ''
  let template = 'ID-{counter}'
  let groupBy: string[] = []
  let generatedValid = true
  const client = getClient()
  const hierarchy = client.getHierarchy()
  $: cardAttribute = isCard || hierarchy.isDerived(_class, card.class.Card)
  $: visibilityFields = cardAttribute
    ? [...hierarchy.getAllAttributes(_class).values()].filter(
        (field) => field.hidden !== true && field.name !== 'title'
      )
    : []
  $: identifier = selectedType === core.class.TypeIdentifier
  $: compoundEnabled = cardAttribute && identifier && compound
  $: canCalculate =
    cardAttribute &&
    (selectedType === core.class.TypeString ||
      selectedType === core.class.TypeNumber ||
      selectedType === core.class.TypeBoolean)
  $: calculated = canCalculate && formulaEnabled
  $: generated = compoundEnabled || calculated

  async function save (): Promise<void> {
    const saveType: Type<PropertyType> | undefined = compoundEnabled
      ? { _class: core.class.TypeIdentifier, label: core.string.Id, icon: core.icon.TypeRef }
      : type
    if (saveType === undefined || (generated && !generatedValid)) return

    const data: Data<AnyAttribute> = {
      attributeOf: _class,
      name: 'custom' + generateId(),
      label: getEmbeddedLabel(name),
      description: description.trim().length > 0 ? getEmbeddedLabel(description.trim()) : undefined,
      icon,
      isCustom: true,
      type: saveType,
      defaultValue: generated ? undefined : defaultValue,
      readonly: generated || readonly,
      automationOnly: generated || readonly,
      required: !generated && required,
      showInForm: !generated && showInForm,
      showInCreate: !generated && showInCreate
    }
    if (compoundEnabled) {
      data.identifierFormat = { template, groupBy }
      data.index = IndexKind.FullText
      data.showInPresenter = true
    } else if (index !== undefined) {
      data.index = index
    }
    if (calculated) data.formula = formula
    if (visibleIf != null) data.visibleIf = visibleIf
    for (const [k, v] of Object.entries(extra)) {
      if (compoundEnabled && k === 'showInPresenter') continue
      data[k] = v
    }
    await client.createDoc(core.class.Attribute, core.space.Model, data)
    close()
  }

  function getTypes (): DropdownIntlItem[] {
    const descendants = hierarchy.getDescendants(core.class.Type)
    const res: DropdownIntlItem[] = []
    for (const descendant of descendants) {
      const _class = hierarchy.getClass(descendant)
      if (_class.label !== undefined && hierarchy.hasMixin(_class, view.mixin.ObjectEditor)) {
        res.push({
          label: _class.label,
          id: _class._id
        })
      }
    }
    return res
  }

  const items = getTypes()
  export let selectedType: Ref<Class<Type<PropertyType>>> | undefined = undefined

  $: selectType(selectedType)

  function selectType (type: Ref<Class<Type<PropertyType>>> | undefined): void {
    if (type === undefined) return
    const _class = hierarchy.getClass(type)
    const editor = hierarchy.as(_class, view.mixin.ObjectEditor)
    if (editor.editor !== undefined) {
      is = editor.editor
    }
  }
  const handleSelection = (e: { detail: Ref<Class<Type<any>>> }): void => {
    selectType(e.detail)
  }
  let typeValid = true
  const handleChange = (e: any): void => {
    typeValid = e.detail.valid ?? (e.detail.type?._class !== type?._class ? true : typeValid)
    if (e.detail.type !== undefined && e.detail.type !== type) {
      type = e.detail?.type
      if (e.detail.preserveOptions !== true) {
        index = e.detail?.index
        defaultValue = e.detail?.defaultValue
        extra = e.detail?.extra ?? {}
      }
    } else {
      index = e.detail?.index ?? index
      defaultValue = e.detail?.defaultValue ?? defaultValue
      extra = e.detail?.extra ?? extra
    }
  }
  function setIcon (): void {
    showPopup(IconPicker, { icon, showEmoji: false, showColor: false }, 'top', async (res) => {
      if (res !== undefined) {
        icon = res.icon
      }
    })
  }
</script>

<Modal
  label={setting.string.CreatingAttribute}
  type={isPopup ? 'type-popup' : 'type-aside'}
  okLabel={presentation.string.Create}
  okAction={save}
  canSave={(compoundEnabled ||
    (typeValid && type !== undefined && (!identifier || type._class === core.class.TypeIdentifier))) &&
    (!generated || generatedValid) &&
    name !== undefined &&
    name.trim().length > 0}
  onCancel={close}
>
  <div class="hulyModal-content__titleGroup">
    <div class="hulyChip-item font-medium-12">
      <Label label={setting.string.Custom} />
    </div>
    <div class="flex items-center">
      <ButtonIcon
        icon={icon ?? setting.icon.Enums}
        size={'medium'}
        iconSize={'large'}
        kind={'tertiary'}
        on:click={setIcon}
      />
      <ModernEditbox bind:value={name} label={core.string.Name} size={'large'} kind={'ghost'} autoFocus />
    </div>
    <EditBox bind:value={description} placeholder={core.string.Description} kind={'ghost'} />
  </div>
  <div class="grid">
    <span class="label">
      <Label label={setting.string.Type} />
    </span>
    <DropdownLabelsIntl
      label={setting.string.Type}
      {items}
      size={'large'}
      width={'100%'}
      bind:selected={selectedType}
      on:selected={handleSelection}
    />
    {#if is && !compoundEnabled}
      <Component
        {is}
        props={{
          type,
          defaultValue,
          isCard,
          width: '100%',
          kind: 'regular',
          size: 'large',
          attributeOf: _class
        }}
        on:change={handleChange}
      />
    {/if}
    {#if cardAttribute && identifier}
      <GeneratedFieldEditor
        owner={_class}
        identifier
        bind:enabled={compound}
        bind:template
        bind:groupBy
        bind:valid={generatedValid}
      />
    {:else if canCalculate}
      <GeneratedFieldEditor
        owner={_class}
        fieldType={type}
        bind:enabled={formulaEnabled}
        bind:formula
        bind:valid={generatedValid}
      />
    {/if}
    {#if !generated}
      <span class="label"><Label label={view.string.AutomationOnly} /></span>
      <Toggle bind:on={readonly} />
      <span class="label"><Label label={setting.string.Required} /></span>
      <Toggle bind:on={required} />
    {/if}
    {#if cardAttribute && !generated}
      <span class="label"><Label label={setting.string.ShowInForm} /></span>
      <Toggle bind:on={showInForm} />
      <span class="label"><Label label={setting.string.ShowInCreate} /></span>
      <Toggle bind:on={showInCreate} />
    {/if}
    {#if cardAttribute}
      <FieldVisibilityEditor
        fields={visibilityFields}
        value={visibleIf}
        on:change={(event) => {
          visibleIf = event.detail
        }}
      />
    {/if}
  </div>
</Modal>

<style lang="scss">
  .grid {
    display: grid;
    grid-template-columns: 1fr 1.5fr;
    grid-auto-rows: minmax(2rem, max-content);
    justify-content: start;
    padding: 0.5rem;
    align-items: center;
    row-gap: 0.5rem;
    column-gap: 1rem;
    height: min-content;
  }
</style>
