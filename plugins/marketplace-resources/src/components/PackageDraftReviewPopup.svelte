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
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import card from '@hcengineering/card'
  import { getCurrentAccount, isOwnerOrMaintainer, type Ref } from '@hcengineering/core'
  import marketplace, {
    parseDefinitionPackageRelease,
    type DefinitionPackageDraft,
    type DefinitionPackageRelease,
    type ResolvedDefinitionPackage
  } from '@hcengineering/marketplace'
  import { getEmbeddedLabel, type Asset, type IntlString } from '@hcengineering/platform'
  import { getClient, MessageViewer } from '@hcengineering/presentation'
  import process from '@hcengineering/process'
  import { jsonToMarkup } from '@hcengineering/text-core'
  import { markdownToMarkup } from '@hcengineering/text-markdown'
  import {
    Breadcrumb,
    Button,
    Dialog,
    IconDropdown,
    Label,
    NavItem,
    Notice,
    Scroller,
    SelectPopup,
    Spinner,
    eventToHTMLElement,
    showPopup
  } from '@hcengineering/ui'
  import { createEventDispatcher, onMount } from 'svelte'
  import {
    createPackageDraftPreview,
    draftCodeMarkup,
    draftDefinitionLabel,
    type PackageDraftPreview
  } from '../package-draft-preview'
  import { hasMarketplace } from '../catalog'
  import DefinitionPackageInstallPopup from './DefinitionPackageInstallPopup.svelte'
  import PublishPackagePopup from './PublishPackagePopup.svelte'
  import PackageDraftCardPreview from './PackageDraftCardPreview.svelte'
  import PackageDraftProcessPreview from './PackageDraftProcessPreview.svelte'
  import PackageDependencies from './PackageDependencies.svelte'
  import PackageFieldLabelsPopup from './PackageFieldLabelsPopup.svelte'
  import { resolvePackageInstallation } from '../installations'

  interface ReviewItem {
    id: string
    label: IntlString
    icon?: Asset
  }

  interface ReviewGroup {
    label: IntlString
    items: ReviewItem[]
  }

  export let draft: DefinitionPackageDraft

  const dispatch = createEventDispatcher<{ close: void }>()
  let dialog: Dialog | undefined
  let release: DefinitionPackageRelease | undefined
  let resolved: ResolvedDefinitionPackage | undefined
  let dependencyError = ''
  let preview: PackageDraftPreview = { cards: [], processes: [] }
  let selectedId: string | undefined
  let reviewMarkup = ''
  let error = ''
  const canInstall = isOwnerOrMaintainer()
  const OVERVIEW: ReviewItem = { id: 'overview', label: marketplace.string.PackageOverview }
  const DEPENDENCIES: ReviewItem = { id: 'dependencies', label: marketplace.string.PackageDependencies }
  const SOURCE: ReviewItem = { id: 'source', label: marketplace.string.PackageSource }

  function loadDraft (current: DefinitionPackageDraft): void {
    error = ''
    dependencyError = ''
    resolved = undefined
    void parseDefinitionPackageRelease(current.release)
      .then(async (value) => {
        if (current !== draft) return
        preview = createPackageDraftPreview(value)
        reviewMarkup = jsonToMarkup(markdownToMarkup(current.review))
        release = value
        if (Object.keys(value.dependencies ?? {}).length > 0) {
          try {
            const tree = await resolvePackageInstallation(value)
            if (current === draft) resolved = tree
          } catch (cause) {
            if (current === draft) dependencyError = cause instanceof Error ? cause.message : String(cause)
          }
        }
      })
      .catch((cause: unknown) => {
        if (current === draft) error = cause instanceof Error ? cause.message : String(cause)
      })
  }

  $: dialog?.maximize()
  onMount(() => loadDraft(draft))

  function reviewGroups (value: PackageDraftPreview): ReviewGroup[] {
    const cardItems = (classId: string, icon: Asset): ReviewItem[] =>
      value.cards
        .filter(({ definition }) => definition._class === classId)
        .map(({ definition }) => ({
          id: `type:${definition._id}`,
          icon,
          label: draftDefinitionLabel(definition.label, definition._id)
        }))
    const groups: ReviewGroup[] = [
      { label: card.string.MasterTags, items: cardItems(card.class.MasterTag, card.icon.MasterTag) },
      { label: card.string.Tags, items: cardItems(card.class.Tag, card.icon.Tag) },
      {
        label: process.string.Processes,
        items: value.processes.map(({ definition }) => ({
          id: `process:${definition._id}`,
          icon: process.icon.Process,
          label: getEmbeddedLabel(definition.name)
        }))
      }
    ]
    return groups.filter(({ items }) => items.length > 0)
  }

  $: groups = reviewGroups(preview)
  $: extraItems = Object.keys(release?.dependencies ?? {}).length > 0 ? [DEPENDENCIES, SOURCE] : [SOURCE]
  $: items = [OVERVIEW, ...groups.flatMap((group) => group.items), ...extraItems]
  $: active = items.find(({ id }) => id === selectedId) ?? items.find(({ id }) => id.startsWith('type:')) ?? OVERVIEW
  $: selectedCard = preview.cards.find(({ definition }) => `type:${definition._id}` === active.id)
  $: selectedProcess = preview.processes.find(({ definition }) => `process:${definition._id}` === active.id)
  $: hasFields = preview.cards.some((item) => item.fields.length > 0)
  $: sourceMarkup = active.id === SOURCE.id ? draftCodeMarkup(draft.release, 'yaml') : ''

  function selectSection (event: MouseEvent): void {
    showPopup(
      SelectPopup,
      {
        value: items.map(({ id, label, icon }) => ({ id, label, icon, isSelected: id === active.id })),
        searchable: true
      },
      eventToHTMLElement(event),
      (id: string | undefined): void => {
        if (id !== undefined) selectedId = id
      }
    )
  }

  function download (): void {
    if (release === undefined) return
    const url = URL.createObjectURL(new Blob([draft.release], { type: 'application/yaml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${release.package.id.replace(/\//g, '-')}-${release.package.version}.package.yaml`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  function install (): void {
    if (!isOwnerOrMaintainer() || release === undefined) return
    showPopup(DefinitionPackageInstallPopup, { source: draft.release, draft }, 'centered')
  }

  function publish (): void {
    if (release === undefined) return
    showPopup(PublishPackagePopup, { source: draft.release }, 'centered')
  }

  function editFieldLabels (): void {
    showPopup(PackageFieldLabelsPopup, { base: { draft } }, 'centered', async (id?: Ref<DefinitionPackageDraft>) => {
      if (id === undefined) return
      try {
        const updated = await getClient().findOne(marketplace.class.DefinitionPackageDraft, { _id: id })
        if (updated !== undefined) {
          draft = updated
          loadDraft(updated)
        }
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause)
      }
    })
  }

  function close (): void {
    dispatch('close')
  }
</script>

<Dialog
  width="72rem"
  height="min(54rem, calc(100dvh - 3rem))"
  padding="0"
  isFullSize
  bind:this={dialog}
  on:fullsize
  on:changeContent
  on:close={close}
>
  <svelte:fragment slot="title">
    <div class="flex-row-center gap-2 min-w-0">
      <Breadcrumb label={getEmbeddedLabel(draft.name)} icon={marketplace.icon.Marketplace} size="large" isCurrent />
      {#if release !== undefined}
        <span class="text-sm content-dark-color flex-no-shrink">v{release.package.version}</span>
      {/if}
    </div>
  </svelte:fragment>
  <div class="flex-col flex-grow min-h-0 min-w-0" data-id="package-draft-review">
    {#if release !== undefined}
      <div class="compact-nav flex-no-shrink" data-id="package-draft-compact-navigation">
        <Button label={active.label} iconRight={IconDropdown} size="small" width="100%" on:click={selectSection} />
      </div>
      <div class="review-layout flex-grow min-h-0 min-w-0">
        <nav class="review-nav background-navpanel-color flex-no-shrink" data-id="package-draft-navigation">
          <Scroller noStretch padding="var(--spacing-2)" bottomPadding="var(--spacing-2)">
            <div class="flex-col gap-2 min-w-0">
              <NavItem
                label={OVERVIEW.label}
                selected={active.id === OVERVIEW.id}
                on:click={() => (selectedId = OVERVIEW.id)}
              />
              {#each groups as group (group.label)}
                <div class="flex-col gap-1">
                  <h3 class="nav-heading font-medium-12 content-dark-color"><Label label={group.label} /></h3>
                  {#each group.items as item (item.id)}
                    <NavItem
                      label={item.label}
                      icon={item.icon}
                      selected={active.id === item.id}
                      shouldTooltip
                      on:click={() => (selectedId = item.id)}
                    />
                  {/each}
                </div>
              {/each}
              <div class="extra-items flex-col gap-1">
                {#each extraItems as item (item.id)}
                  <NavItem
                    label={item.label}
                    selected={active.id === item.id}
                    on:click={() => (selectedId = item.id)}
                  />
                {/each}
              </div>
            </div>
          </Scroller>
        </nav>
        <div class="flex-col flex-grow min-h-0 min-w-0">
          {#key active.id}
            <Scroller align="center" padding="var(--spacing-4)" bottomPadding="var(--spacing-4)" noStretch>
              <div class="hulyComponent-content gap" data-id="package-draft-scroll-content">
                {#if selectedCard !== undefined}
                  <PackageDraftCardPreview
                    item={selectedCard}
                    cards={preview.cards}
                    processes={preview.processes}
                    documents={release.definition.docs}
                    on:type={(event) => (selectedId = `type:${event.detail}`)}
                    on:process={(event) => (selectedId = `process:${event.detail}`)}
                  />
                {:else if selectedProcess !== undefined}
                  <h2>{selectedProcess.definition.name}</h2>
                  <PackageDraftProcessPreview
                    preview={selectedProcess}
                    documents={release.definition.docs}
                    draftId={draft._id}
                  />
                {:else if active.id === DEPENDENCIES.id}
                  {#if dependencyError}<Notice label={getEmbeddedLabel(dependencyError)} kind="error" />{/if}
                  <PackageDependencies {release} {resolved} />
                {:else if active.id === SOURCE.id}
                  <div class="overflow-x-auto" data-id="package-draft-source">
                    <MessageViewer message={sourceMarkup} />
                  </div>
                {:else}
                  {#if release.package.description}<p class="description content-dark-color">
                      {release.package.description}
                    </p>{/if}
                  <div class="overflow-x-auto" data-id="package-draft-explanation">
                    <MessageViewer message={reviewMarkup} />
                  </div>
                  {#if !canInstall}<Notice label={marketplace.string.InstallationRequiresMaintainer} />{/if}
                {/if}
              </div>
            </Scroller>
          {/key}
        </div>
      </div>
    {:else if !error}
      <div class="flex-center flex-grow p-5"><Spinner /></div>
    {/if}
    {#if error}
      <div class="p-5" data-id="package-draft-error"><Notice label={getEmbeddedLabel(error)} kind="error" /></div>
    {/if}
  </div>
  <svelte:fragment slot="footerLeft">
    {#if hasFields && draft.author === getCurrentAccount().uuid}
      <Button label={marketplace.string.EditFieldLabels} on:click={editFieldLabels} />
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="footerRight">
    <Button label={marketplace.string.Export} disabled={release === undefined} on:click={download} />
    {#if hasMarketplace()}<Button
        label={marketplace.string.PublishPackage}
        disabled={release === undefined}
        on:click={publish}
      />{/if}
    {#if canInstall}<Button
        label={marketplace.string.InstallPackage}
        kind="primary"
        disabled={release === undefined}
        on:click={install}
      />{/if}
  </svelte:fragment>
</Dialog>

<style>
  h2,
  h3,
  p {
    margin: 0;
  }
  h2 {
    font-size: 1.25rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .description {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.6;
  }
  .review-layout {
    display: flex;
  }
  .review-nav {
    display: flex;
    width: clamp(12rem, 25vw, 17rem);
    border-right: 1px solid var(--theme-divider-color);
  }
  .nav-heading {
    padding: var(--spacing-2) var(--spacing-2) 0;
  }
  .extra-items {
    border-top: 1px solid var(--theme-divider-color);
    padding-top: var(--spacing-2);
  }
  .compact-nav {
    display: none;
  }
  @media (max-width: 45rem) {
    .review-nav {
      display: none;
    }
    .compact-nav {
      display: flex;
      padding: var(--spacing-2) var(--spacing-4);
      border-bottom: 1px solid var(--theme-divider-color);
    }
  }
</style>
