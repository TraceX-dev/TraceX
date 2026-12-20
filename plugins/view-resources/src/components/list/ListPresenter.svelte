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
  import contact, { PermissionsStore } from '@hcengineering/contact'
  import core, { AnyAttribute, Doc, Ref, Relation, TypedSpace, getObjectValue } from '@hcengineering/core'
  import { getResource } from '@hcengineering/platform'
  import { getClient, updateAttribute } from '@hcengineering/presentation'
  import { AttributeModel } from '@hcengineering/view'
  import { createEventDispatcher, onMount } from 'svelte'
  import { Readable } from 'svelte/store'
  import { canChangeAttribute, FixedColumn, restrictionStore } from '../..'
  import { isViewAttributeVisible, parseRelationAttributeKey, resolveRelationTargets } from '../../utils'
  import DividerPresenter from './DividerPresenter.svelte'

  import { isObjectAttributeReadonly } from '../../readonly'

  export let docObject: Doc
  export let attributeModel: AttributeModel
  export let onChange: ((value: any) => void) | undefined
  export let value: any
  export let props: Record<string, any>
  export let hideDivider: boolean = false
  export let compactMode: boolean = false
  export let readonly: boolean = false

  const dispatch = createEventDispatcher()
  const client = getClient()
  const hierarchy = client.getHierarchy()

  $: dp = attributeModel?.displayProps

  function joinProps (
    attribute: AttributeModel,
    object: Doc,
    props: Record<string, any>,
    readonly: boolean,
    value: unknown
  ) {
    const readonlyParams =
      readonly ||
      isObjectAttributeReadonly(object, attribute, client.getHierarchy()) ||
      (attribute?.attribute?.readonly ?? false)
        ? {
            readonly: true,
            disabled: true,
            editable: false,
            isEditable: false,
            onChange: undefined
          }
        : {}
    const clearAttributeProps = attribute.props
    if (attribute.attribute?.type._class === core.class.EnumOf) {
      return { value, ...clearAttributeProps, type: attribute.attribute.type, ...props, ...readonlyParams }
    }
    return { value, object, ...clearAttributeProps, space: object.space, ...props, ...readonlyParams }
  }
  const translateSize = (e: CustomEvent): void => {
    if (e.detail === undefined) return
    dispatch('resize', e.detail)
  }

  let permissionsStore: Readable<PermissionsStore> | undefined = undefined

  onMount(async () => {
    permissionsStore = await getResource(contact.store.Permissions)
  })

  function canChangeAttr (
    object: Doc,
    attr: AnyAttribute | undefined,
    permissionsStore: PermissionsStore | undefined
  ): boolean {
    if (attr === undefined) return true
    if (permissionsStore === undefined) return true
    return canChangeAttribute(attr, object.space as Ref<TypedSpace>, permissionsStore, object._class)
  }

  $: relAttr = parseRelationAttributeKey(attributeModel.key)
  $: relTargets =
    relAttr !== undefined
      ? resolveRelationTargets(docObject, attributeModel.key).filter((target) =>
          isViewAttributeVisible(attributeModel, target, hierarchy, true)
        )
      : []
  $: visible = relAttr !== undefined || isViewAttributeVisible(attributeModel, docObject, hierarchy)

  function getRelationOnChange (
    relation: Relation,
    attrName: string,
    attr: AnyAttribute | undefined,
    permissions: PermissionsStore | undefined
  ): ((val: any) => void) | undefined {
    if (readonly || $restrictionStore.readonly || attr === undefined || attr.readonly === true) return undefined
    if (!canChangeAttr(relation, attr, permissions)) return undefined
    return (val: any) => {
      if (readonly || $restrictionStore.readonly || attr.readonly === true) return
      void updateAttribute(client, relation, relation._class, { key: attrName, attr }, val)
    }
  }
</script>

{#if visible && dp?.dividerBefore === true && !hideDivider}
  <DividerPresenter />
{/if}
{#if relAttr !== undefined}
  {#if relTargets.length > 0}
    {@const attrName = relAttr.attrName}
    {#if dp?.fixed}
      <FixedColumn key={`list_item_${dp.key}`} justify={dp.fixed}>
        <div class="flex-row-center flex-gap-1">
          {#each relTargets as rel (rel._id)}
            <svelte:component
              this={attributeModel.presenter}
              onChange={getRelationOnChange(rel, attrName, attributeModel.attribute, $permissionsStore)}
              kind={'list'}
              {compactMode}
              label={attributeModel.label}
              attribute={attributeModel.attribute}
              {...joinProps(
                attributeModel,
                rel,
                props,
                readonly ||
                  $restrictionStore.readonly ||
                  !canChangeAttr(rel, attributeModel.attribute, $permissionsStore),
                getObjectValue(attrName, rel)
              )}
              on:resize={translateSize}
            />
          {/each}
        </div>
      </FixedColumn>
    {:else}
      <div class="flex-row-center flex-gap-1">
        {#each relTargets as rel (rel._id)}
          <svelte:component
            this={attributeModel.presenter}
            onChange={getRelationOnChange(rel, attrName, attributeModel.attribute, $permissionsStore)}
            kind={'list'}
            label={attributeModel.label}
            {compactMode}
            attribute={attributeModel.attribute}
            {...joinProps(
              attributeModel,
              rel,
              props,
              readonly ||
                $restrictionStore.readonly ||
                !canChangeAttr(rel, attributeModel.attribute, $permissionsStore),
              getObjectValue(attrName, rel)
            )}
            on:resize={translateSize}
          />
        {/each}
      </div>
    {/if}
  {/if}
{:else if visible && dp?.fixed}
  <FixedColumn key={`list_item_${dp.key}`} justify={dp.fixed}>
    <svelte:component
      this={attributeModel.presenter}
      {onChange}
      kind={'list'}
      {compactMode}
      label={attributeModel.label}
      attribute={attributeModel.attribute}
      {...joinProps(
        attributeModel,
        docObject,
        props,
        readonly ||
          $restrictionStore.readonly ||
          !canChangeAttr(docObject, attributeModel.attribute, $permissionsStore),
        value
      )}
      on:resize={translateSize}
    />
  </FixedColumn>
{:else if visible}
  <svelte:component
    this={attributeModel.presenter}
    {onChange}
    kind={'list'}
    label={attributeModel.label}
    {compactMode}
    attribute={attributeModel.attribute}
    {...joinProps(
      attributeModel,
      docObject,
      props,
      readonly || $restrictionStore.readonly || !canChangeAttr(docObject, attributeModel.attribute, $permissionsStore),
      value
    )}
    on:resize={translateSize}
  />
{/if}
