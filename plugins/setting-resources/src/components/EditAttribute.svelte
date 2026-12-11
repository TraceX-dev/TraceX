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
    AttributePermission,
    Class,
    DocumentUpdate,
    IndexKind,
    PropertyType,
    Ref,
    Type,
    updateReferenceFilters
  } from '@hcengineering/core'
  import { Asset, getEmbeddedLabel, getResource, translateCB } from '@hcengineering/platform'
  import presentation, { getClient, MessageBox } from '@hcengineering/presentation'
  import {
    AnyComponent,
    ButtonIcon,
    Component,
    DropdownIntlItem,
    DropdownLabelsIntl,
    EditBox,
    IconDelete,
    Label,
    Modal,
    ModernEditbox,
    showPopup,
    themeStore,
    Toggle
  } from '@hcengineering/ui'
  import { FieldVisibilityEditor, IconPicker } from '@hcengineering/view-resources'
  import view from '@hcengineering/view-resources/src/plugin'
  import { createEventDispatcher } from 'svelte'
  import setting from '../plugin'
  import { clearSettingsStore } from '../store'
  import GeneratedFieldEditor from './GeneratedFieldEditor.svelte'

  export let attribute: AnyAttribute
  export let exist: boolean
  export let disabled: boolean = true
  export let noTopIndent: boolean = false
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
  let type: Type<PropertyType> | undefined = attribute.type
  let index: IndexKind | undefined = attribute.index
  let defaultValue: any | undefined = attribute.defaultValue
  let icon: Asset | undefined = attribute.icon
  let automationOnly =
    attribute.formula == null && attribute.identifierFormat == null && (attribute.automationOnly ?? false)
  let required = attribute.required ?? false
  let showInForm = attribute.showInForm ?? false
  let showInCreate = attribute.showInCreate ?? false
  let visibleIf: AnyAttribute['visibleIf'] | null = attribute.visibleIf
  let extra: Record<string, any> = {}
  let is: AnyComponent | undefined
  let formulaEnabled = attribute.formula != null
  let compound = attribute.identifierFormat != null
  let formula = attribute.formula ?? ''
  let template = attribute.identifierFormat?.template ?? 'ID-{counter}'
  let groupBy = attribute.identifierFormat?.groupBy ?? []
  let generatedValid = true
  let showInPresenter = attribute.showInPresenter ?? true

  const client = getClient()
  const hierarchy = client.getHierarchy()
  $: cardAttribute = isCard || hierarchy.isDerived(attribute.attributeOf, card.class.Card)
  $: visibilityFields = cardAttribute
    ? [...hierarchy.getAllAttributes(attribute.attributeOf).values()].filter(
        (field) => field.hidden !== true && field.name !== 'title' && field._id !== attribute._id
      )
    : []
  $: identifier = selectedType === core.class.TypeIdentifier
  $: compoundEnabled = cardAttribute && attribute.isCustom === true && identifier && compound
  $: canCalculate =
    cardAttribute &&
    attribute.isCustom === true &&
    (selectedType === core.class.TypeString ||
      selectedType === core.class.TypeNumber ||
      selectedType === core.class.TypeBoolean)
  $: calculated = canCalculate && formulaEnabled
  $: generated = calculated || compoundEnabled

  translateCB(attribute.label, {}, $themeStore.language, (p) => {
    name = p
  })
  translateCB(attribute.description ?? getEmbeddedLabel(''), {}, $themeStore.language, (p) => {
    description = p
  })

  async function save (): Promise<void> {
    if (disabled || (generated && !generatedValid) || (!compoundEnabled && !typeValid)) {
      return
    }

    const update: DocumentUpdate<AnyAttribute> = {}
    const newLabel = getEmbeddedLabel(name)
    if (newLabel !== attribute.label) {
      update.label = newLabel
    }
    const newDescription = description.trim().length > 0 ? getEmbeddedLabel(description.trim()) : undefined
    if (newDescription !== attribute.description) {
      update.description = newDescription
    }
    const savedDefault = generated ? null : defaultValue
    if (savedDefault !== attribute.defaultValue && (attribute.defaultValue != null || !generated)) {
      update.defaultValue = savedDefault
    }
    if (icon !== attribute.icon) {
      update.icon = icon
    }
    if (compoundEnabled) {
      if (attribute.type._class !== core.class.TypeIdentifier) {
        update.type = { _class: core.class.TypeIdentifier, label: core.string.Id, icon: core.icon.TypeRef }
      }
      if (attribute.index !== IndexKind.FullText) update.index = IndexKind.FullText
      if (showInPresenter !== attribute.showInPresenter) update.showInPresenter = showInPresenter
      if (
        template !== attribute.identifierFormat?.template ||
        JSON.stringify(groupBy) !== JSON.stringify(attribute.identifierFormat.groupBy)
      ) {
        update.identifierFormat = { template, groupBy }
      }
    } else if (!exist) {
      if (index !== attribute.index) {
        update.index = index
      }
      if (type !== attribute.type) {
        update.type = type
      }
    }
    if (exist && type !== undefined) {
      const updatedType = updateReferenceFilters(attribute.type, type)
      if (updatedType !== attribute.type) update.type = updatedType
    }
    const savedFormula = calculated ? formula : null
    if (savedFormula !== (attribute.formula ?? null)) update.formula = savedFormula
    const savedReadonly = generated || automationOnly
    if (savedReadonly !== (attribute.automationOnly ?? false)) {
      update.readonly = savedReadonly
      update.automationOnly = savedReadonly
    }
    if ((!generated && required) !== (attribute.required ?? false)) {
      update.required = !generated && required
    }
    if ((!generated && showInForm) !== (attribute.showInForm ?? false)) {
      update.showInForm = !generated && showInForm
    }
    if ((!generated && showInCreate) !== (attribute.showInCreate ?? false)) {
      update.showInCreate = !generated && showInCreate
    }
    if (visibleIf !== attribute.visibleIf) {
      if (visibleIf == null) update.$unset = { visibleIf: '' }
      else update.visibleIf = visibleIf
    }
    for (const [k, v] of Object.entries(extra)) {
      if (attribute[k] === v || (compoundEnabled && k === 'showInPresenter')) continue
      update[k] = v
    }
    await client.updateDoc(attribute._class, attribute.space, attribute._id, update)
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
  let selectedType: Ref<Class<Type<PropertyType>>> = attribute.type._class

  $: selectedType && selectType(selectedType)

  function selectType (type: Ref<Class<Type<PropertyType>>>): void {
    const _class = hierarchy.getClass(type)
    const editor = hierarchy.as(_class, view.mixin.ObjectEditor)
    if (editor.editor !== undefined) {
      is = editor.editor
    }
  }
  const handleSelect = (e: any) => {
    selectType(e.detail)
  }
  let typeValid = true
  const handleChange = (e: any) => {
    typeValid = e.detail.valid ?? (e.detail.type?._class !== type?._class ? true : typeValid)
    if (e.detail.type !== undefined && e.detail.type !== type && !disabled) {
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

  async function remove (evt: MouseEvent): Promise<void> {
    const impl = await getResource(view.actionImpl.Delete)
    await impl(attribute, evt, {
      afterDelete: () => {
        close()
      }
    })
  }

  async function hide (): Promise<void> {
    const value = !attribute.hidden
    attribute.hidden = value
    await client.update(attribute, { hidden: value })
  }

  function setIcon (): void {
    showPopup(IconPicker, { icon, showEmoji: false, showColor: false }, 'top', async (res) => {
      if (res !== undefined) {
        icon = res.icon
      }
    })
  }

  let isRestricted: boolean =
    client.getModel().findObject(getAttributePermissionRef(attribute, false)) !== undefined ||
    client.getModel().findObject(getAttributePermissionRef(attribute, true)) !== undefined

  function getAttributePermissionRef (attr: AnyAttribute, forbidden: boolean): Ref<AttributePermission> {
    return `${attr._id}_${forbidden ? 'forbidden' : 'allowed'}` as Ref<AttributePermission>
  }

  function changeRestricted (): void {
    showPopup(
      MessageBox,
      {
        label: setting.string.Restricted,
        message: setting.string.RestrictedAttributeWarning,
        action: async () => {
          isRestricted = true
          const isMixin = hierarchy.isMixin(attribute.attributeOf)
          const txClass = isMixin ? core.class.TxMixin : core.class.TxUpdateDoc
          const txMatchQ = isMixin ? `attributes.${attribute.name}` : `operations.${attribute.name}`
          await client.createDoc(
            core.class.AttributePermission,
            core.space.Model,
            {
              objectClass: attribute.attributeOf,
              txClass,
              txMatch: {
                [txMatchQ]: { $exists: true }
              },
              scope: 'space',
              forbid: false,
              label: view.string.AllowAttributeChanges,
              description: attribute.label,
              attribute: attribute._id
            },
            getAttributePermissionRef(attribute, false)
          )
          await client.createDoc(
            core.class.AttributePermission,
            core.space.Model,
            {
              objectClass: attribute.attributeOf,
              txClass,
              txMatch: {
                [txMatchQ]: { $exists: true }
              },
              scope: 'space',
              forbid: true,
              label: view.string.ForbidAttributeChanges,
              description: attribute.label,
              attribute: attribute._id
            },
            getAttributePermissionRef(attribute, true)
          )
        }
      },
      'top',
      (res) => {
        if (res !== undefined) {
          isRestricted = res
        }
      }
    )
  }
</script>

<Modal
  label={setting.string.EditAttribute}
  type={isPopup ? 'type-popup' : 'type-aside'}
  okLabel={presentation.string.Save}
  okAction={save}
  canSave={(compoundEnabled || typeValid) &&
    (!generated || generatedValid) &&
    name !== undefined &&
    name.trim().length > 0 &&
    !disabled}
  onCancel={close}
  {noTopIndent}
>
  <svelte:fragment slot="actions">
    {#if !disabled}
      <ButtonIcon
        icon={attribute.hidden ? view.icon.EyeCrossed : view.icon.Eye}
        tooltip={{ label: attribute.hidden ? view.string.Show : view.string.Hide }}
        size="small"
        kind="tertiary"
        {disabled}
        on:click={hide}
      />
      {#if attribute.isCustom}
        <ButtonIcon icon={IconDelete} size="small" kind="tertiary" {disabled} on:click={remove} />
      {/if}
    {/if}
  </svelte:fragment>
  <div class="hulyModal-content__titleGroup">
    <div class="flex items-center">
      <ButtonIcon
        icon={icon ?? setting.icon.Enums}
        size="medium"
        iconSize="large"
        kind="tertiary"
        {disabled}
        on:click={setIcon}
      />
      <ModernEditbox bind:value={name} label={core.string.Name} size="large" kind="ghost" width="100%" {disabled} />
    </div>
    <EditBox bind:value={description} placeholder={core.string.Description} kind="ghost" {disabled} />
  </div>
  <div class="grid">
    <span class="label">
      <Label label={setting.string.Type} />
    </span>
    {#if exist || attribute.identifierFormat != null}
      <Label label={attribute.type.label} />
    {:else}
      <DropdownLabelsIntl
        label={setting.string.Type}
        {items}
        size="large"
        width="100%"
        bind:selected={selectedType}
        on:selected={handleSelect}
        {disabled}
      />
    {/if}
    {#if is && !compoundEnabled}
      <Component
        {is}
        props={{
          isCard,
          type,
          defaultValue,
          width: '100%',
          editable: !exist && !disabled,
          kind: 'regular',
          size: 'large',
          attribute,
          attributeOf: attribute.attributeOf
        }}
        {disabled}
        on:change={handleChange}
      />
    {/if}
    {#if cardAttribute && attribute.isCustom && identifier}
      <GeneratedFieldEditor
        owner={attribute.attributeOf}
        {attribute}
        identifier
        {disabled}
        fixed={attribute.identifierFormat != null}
        bind:enabled={compound}
        bind:template
        bind:groupBy
        bind:valid={generatedValid}
      />
      {#if compoundEnabled}
        <span class="label"><Label label={setting.string.ShowInTitle} /></span>
        <Toggle bind:on={showInPresenter} {disabled} />
      {/if}
    {:else if canCalculate}
      <GeneratedFieldEditor
        owner={attribute.attributeOf}
        {attribute}
        fieldType={type}
        {disabled}
        bind:enabled={formulaEnabled}
        bind:formula
        bind:valid={generatedValid}
      />
    {/if}
    {#if !generated}
      <span class="label"><Label label={view.string.AutomationOnly} /></span>
      <Toggle bind:on={automationOnly} disabled={disabled || attribute.isCustom !== true} />
      <span class="label"><Label label={setting.string.Required} /></span>
      <Toggle bind:on={required} {disabled} />
    {/if}
    {#if cardAttribute && !generated}
      <span class="label"><Label label={setting.string.ShowInForm} /></span>
      <Toggle bind:on={showInForm} {disabled} />
      <span class="label"><Label label={setting.string.ShowInCreate} /></span>
      <Toggle bind:on={showInCreate} {disabled} />
    {/if}
    {#if cardAttribute && attribute.name !== 'title'}
      <FieldVisibilityEditor
        fields={visibilityFields}
        value={visibleIf}
        {disabled}
        on:change={(event) => {
          visibleIf = event.detail
        }}
      />
    {/if}
    <span class="label">
      <Label label={setting.string.Restricted} />
    </span>
    <Toggle on={isRestricted} disabled={isRestricted || attribute.isCustom !== true} on:change={changeRestricted} />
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
