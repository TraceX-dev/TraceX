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
  import card from '@hcengineering/card'
  import core, { type Class, type Doc, type Enum, type Ref } from '@hcengineering/core'
  import marketplace, { TAG_PACKAGE_PARENT } from '@hcengineering/marketplace'
  import { getEmbeddedLabel, type Asset, type IntlString } from '@hcengineering/platform'
  import { getClient, IconWithEmoji } from '@hcengineering/presentation'
  import process, { type AuthoringNativeDocument } from '@hcengineering/process'
  import { Breadcrumbs, Icon, IconLink, Label, NavItem } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { createEventDispatcher } from 'svelte'
  import {
    draftDefinitionLabel,
    draftFieldGroups,
    type DraftCardPreview,
    type DraftProcessPreview
  } from '../package-draft-preview'
  import PackageDraftType from './PackageDraftType.svelte'

  export let item: DraftCardPreview
  export let cards: readonly DraftCardPreview[]
  export let processes: readonly DraftProcessPreview[]
  export let documents: readonly AuthoringNativeDocument[]

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const model = client.getModel()
  const dispatch = createEventDispatcher<{ type: string, process: string }>()
  const propertiesLabel =
    model.findAllSync(card.class.MasterTagEditorSection, { id: 'properties' })[0]?.label ?? marketplace.string.Fields

  function classLabel (id: unknown, definitions: readonly DraftCardPreview[]): IntlString {
    if (typeof id !== 'string') return getEmbeddedLabel('—')
    if (id === TAG_PACKAGE_PARENT) return core.string.TargetClass
    const local = definitions.find(({ definition }) => definition._id === id)?.definition
    return draftDefinitionLabel(local?.label ?? hierarchy.findClass(id as Ref<Class<Doc>>)?.label, id)
  }

  function definitionIcon (doc: AuthoringNativeDocument): { icon: Asset | typeof IconWithEmoji, iconProps?: object } {
    const fallback = doc._class === card.class.Tag ? card.icon.Tag : card.icon.MasterTag
    if (doc.icon === view.ids.IconWithEmoji) {
      const color = doc.color
      if (typeof color === 'string' || typeof color === 'number' || Array.isArray(color)) {
        return { icon: IconWithEmoji, iconProps: { icon: color } }
      }
      return { icon: fallback }
    }
    return { icon: typeof doc.icon === 'string' ? (doc.icon as Asset) : fallback }
  }

  $: definition = item.definition
  $: breadcrumbs = [
    ...(typeof definition.extends === 'string' && definition.extends !== card.class.Card
      ? [{ id: definition.extends, label: classLabel(definition.extends, cards) }]
      : []),
    { id: definition._id, label: draftDefinitionLabel(definition.label, definition._id), ...definitionIcon(definition) }
  ]
  $: groups = draftFieldGroups(item, cards, hierarchy)
  $: tags = cards.filter(({ definition: tag }) => tag._class === card.class.Tag && tag.extends === definition._id)
  $: relations = documents.filter(
    (doc) => doc._class === core.class.Association && (doc.classA === definition._id || doc.classB === definition._id)
  )
  $: typeProcesses = processes.filter(({ definition: proc }) => proc.masterTag === definition._id)

  function enumValues (value: unknown, definitions: readonly AuthoringNativeDocument[]): string[] {
    let type = value
    while (type !== null && typeof type === 'object' && '_class' in type) {
      if (type._class === core.class.ArrOf && 'of' in type) {
        type = type.of
      } else if (type._class === core.class.EnumOf && 'of' in type && typeof type.of === 'string') {
        const id = type.of
        const local = definitions.find((doc) => doc._id === id && doc._class === core.class.Enum)
        if (local !== undefined && Array.isArray(local.enumValues)) {
          return local.enumValues.filter((choice): choice is string => typeof choice === 'string')
        }
        return model.findObject<Enum>(id as Ref<Enum>)?.enumValues ?? []
      } else break
    }
    return []
  }

  function defaultLabel (value: unknown): string {
    if (typeof value === 'string') return value
    return JSON.stringify(value) ?? '—'
  }
</script>

<div class="flex-col gap-4" data-id="package-draft-card-type">
  <div class="card-heading flex-col gap-2 min-w-0">
    <Breadcrumbs items={breadcrumbs} selected={breadcrumbs.length - 1} currentOnly />
    {#if typeof definition.description === 'string' && definition.description !== ''}
      <p class="text-sm content-dark-color">{definition.description}</p>
    {/if}
  </div>

  {#if groups.length > 0}
    <section class="hulyTableAttr-container" data-id="package-draft-fields">
      <div class="hulyTableAttr-header font-medium-12"><span><Label label={propertiesLabel} /></span></div>
      {#each groups as group (group.id)}
        <div class="hulyTableAttr-content">
          {#if group.id !== definition._id}
            <h3 class="group-label font-medium-12 content-dark-color"><Label label={group.label} /></h3>
          {/if}
          <dl class="details-list">
            {#each group.fields as field (field._id)}
              {@const values = enumValues(field.type, documents)}
              <div class="details-row" data-id="package-draft-field">
                <dt class="flex-col gap-1 min-w-0">
                  <div class="flex-row-center flex-wrap gap-2">
                    <Label label={draftDefinitionLabel(field.label, String(field.name ?? field._id))} />
                    {#if field.required === true}
                      <small class="content-dark-color"><Label label={marketplace.string.Required} /></small>
                    {/if}
                  </div>
                  {#if typeof field.description === 'string' && field.description !== ''}
                    <small class="content-dark-color"
                      ><Label label={draftDefinitionLabel(field.description, '')} /></small
                    >
                  {/if}
                </dt>
                <dd class="flex-col gap-1 min-w-0 content-dark-color">
                  <span><PackageDraftType value={field.type} {documents} /></span>
                  {#if values.length > 0}<small>{values.join(' · ')}</small>{/if}
                  {#if field.defaultValue !== undefined}
                    <small><Label label={marketplace.string.DefaultValue} /> · {defaultLabel(field.defaultValue)}</small
                    >
                  {/if}
                </dd>
              </div>
            {/each}
          </dl>
        </div>
      {/each}
    </section>
  {/if}

  {#if tags.length > 0}
    <section class="hulyTableAttr-container" data-id="package-draft-tags">
      <div class="hulyTableAttr-header font-medium-12">
        <Icon icon={card.icon.Tags} size="small" /><span><Label label={card.string.Tags} /></span>
      </div>
      <div class="hulyTableAttr-content link-list">
        {#each tags as { definition: tag } (tag._id)}
          <NavItem
            {...definitionIcon(tag)}
            label={draftDefinitionLabel(tag.label, tag._id)}
            on:click={() => dispatch('type', tag._id)}
          />
        {/each}
      </div>
    </section>
  {/if}

  {#if relations.length > 0}
    <section class="hulyTableAttr-container" data-id="package-draft-relations">
      <div class="hulyTableAttr-header font-medium-12">
        <IconLink size="small" /><span><Label label={core.string.Relations} /></span>
      </div>
      <div class="hulyTableAttr-content">
        <dl class="details-list">
          {#each relations as relation (relation._id)}
            {@const fromA = relation.classA === definition._id}
            <div class="details-row">
              <dt>{String((fromA ? relation.nameB : relation.nameA) ?? relation._id)}</dt>
              <dd class="content-dark-color">
                <Label label={classLabel(fromA ? relation.classB : relation.classA, cards)} />
                {#if typeof relation.type === 'string'}
                  · {relation.type}{/if}
              </dd>
            </div>
          {/each}
        </dl>
      </div>
    </section>
  {/if}

  {#if typeProcesses.length > 0}
    <section class="hulyTableAttr-container">
      <div class="hulyTableAttr-header font-medium-12">
        <Icon icon={process.icon.Process} size="small" /><span><Label label={process.string.Processes} /></span>
      </div>
      <div class="hulyTableAttr-content link-list">
        {#each typeProcesses as { definition: proc } (proc._id)}
          <NavItem
            icon={process.icon.Process}
            label={getEmbeddedLabel(proc.name)}
            on:click={() => dispatch('process', proc._id)}
          />
        {/each}
      </div>
    </section>
  {/if}
</div>

<style>
  p,
  h3,
  dl,
  dd {
    margin: 0;
  }
  .card-heading p {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    line-height: 1.5;
  }
  .group-label {
    padding: var(--spacing-2) var(--spacing-4) 0;
  }
  .details-list {
    width: 100%;
  }
  .details-row {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    align-items: start;
    gap: var(--spacing-3);
    padding: var(--spacing-2) var(--spacing-4);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .details-row + .details-row {
    border-top: 1px solid var(--theme-divider-color);
  }
  .link-list {
    align-items: stretch;
    padding: var(--spacing-1) var(--spacing-2);
  }
</style>
