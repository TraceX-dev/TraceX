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
  import card, { type MasterTag } from '@hcengineering/card'
  import { type Ref } from '@hcengineering/core'
  import marketplace, {
    parseDefinitionPackageRelease,
    getDefinitionPackageProcessSlots,
    hasDefinitionPackageTagDestination,
    TAG_PACKAGE_PARENT,
    type DefinitionPackageDestination,
    type DefinitionPackageDraft,
    type DefinitionPackageInstallation,
    type DefinitionPackageRelease,
    type ResolvedDefinitionPackage
  } from '@hcengineering/marketplace'
  import process, { type Process } from '@hcengineering/process'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { Button, Dialog, Label, Notice, showPopup } from '@hcengineering/ui'
  import { createEventDispatcher, onMount } from 'svelte'
  import { installDefinitionPackage, resolvePackageInstallation } from '../installations'
  import PackageDependencies from './PackageDependencies.svelte'
  import PackageProcessDestinations from './PackageProcessDestinations.svelte'
  import DefinitionPackageUpdatePopup from './DefinitionPackageUpdatePopup.svelte'
  import PackageCard from './PackageCard.svelte'
  import { getPackageName } from '../package-presentation'

  export let source: string
  export let masterTag: Ref<MasterTag> | undefined = undefined
  export let draft: DefinitionPackageDraft | undefined = undefined

  const dispatch = createEventDispatcher<{ close: boolean }>()
  let release: DefinitionPackageRelease | undefined
  let resolved: ResolvedDefinitionPackage | undefined
  let members: Process[] = []
  let tagParent = false
  let existing: DefinitionPackageInstallation[] = []
  let destinations: Record<string, DefinitionPackageDestination> = {}
  let busy = false
  let error = ''

  onMount(() => {
    void parseDefinitionPackageRelease(source)
      .then(async (value) => {
        release = value
        tagParent = hasDefinitionPackageTagDestination(value.definition)
        members =
          value.definition.kind === 'process'
            ? (value.definition.docs.filter((doc) => doc._class === process.class.Process) as unknown as Process[])
            : []
        if (masterTag !== undefined && value.definition.kind === 'process') {
          destinations = Object.fromEntries(members.map((member) => [member._id, { masterTag, bindings: {} }]))
        } else if (masterTag !== undefined && tagParent) {
          destinations = { [TAG_PACKAGE_PARENT]: { masterTag, bindings: {} } }
        }
        existing = (await getClient().findAll(marketplace.class.DefinitionPackageInstallation, {})).filter(
          (installation) =>
            installation.package.id === value.package.id && installation.package.author === value.package.author
        )
        resolved = await resolvePackageInstallation(value)
      })
      .catch((cause: unknown) => {
        error = cause instanceof Error ? cause.message : String(cause)
      })
  })

  async function install (): Promise<void> {
    if (busy || release === undefined) return
    busy = true
    error = ''
    try {
      await installDefinitionPackage(release, destinations, draft)
      dispatch('close', true)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      busy = false
    }
  }

  $: canInstall =
    release !== undefined &&
    resolved !== undefined &&
    (!tagParent || destinations[TAG_PACKAGE_PARENT] !== undefined) &&
    members.every((member) => {
      const target = destinations[member._id]
      return (
        target !== undefined &&
        Object.keys(getDefinitionPackageProcessSlots(member, members)).every(
          (key) => (target.bindings[key]?.trim().length ?? 0) > 0
        )
      )
    })
</script>

<Dialog
  label={marketplace.string.InstallPackage}
  width="44rem"
  height="min(44rem, calc(100dvh - 2rem))"
  scrollable
  padding="var(--spacing-3)"
  on:close={() => {
    if (!busy) dispatch('close', false)
  }}
>
  <div class="flex-col flex-gap-4">
    {#if release !== undefined}
      <PackageCard
        name={getPackageName(release)}
        version={release.package.version}
        description={release.package.description}
        kind={release.definition.kind}
      />
      {#if existing.length > 0}
        <Label label={marketplace.string.InstalledPackages} />
        {#each existing as installation (installation._id)}
          <div class="flex-between flex-wrap flex-gap-2">
            <span>{installation.name} · {installation.package.version}</span>
            <Button
              label={marketplace.string.UpdatePackage}
              kind="secondary"
              disabled={busy}
              on:click={() =>
                showPopup(DefinitionPackageUpdatePopup, { source, installation, draft }, 'centered', (result) => {
                  if (result === true) dispatch('close', true)
                })}
            />
          </div>
        {/each}
      {/if}
      {#if release.definition.kind === 'card'}
        {#each [card.class.MasterTag, card.class.Tag] as classId (classId)}
          {@const types = release.definition.docs.filter((doc) => doc._class === classId)}
          {#if types.length > 0}
            <div class="flex-col flex-gap-2">
              <span class="text-sm content-dark-color">
                <Label label={classId === card.class.Tag ? card.string.Tags : card.string.MasterTags} />
              </span>
              {#each types as type (type._id)}
                <span>{String(type.label ?? type._id).replace(/^embedded:embedded:/, '')}</span>
              {/each}
            </div>
          {/if}
        {/each}
      {/if}
      <PackageProcessDestinations {members} {tagParent} bind:destinations {busy} />
      <PackageDependencies {release} {resolved} />
    {/if}
    {#if error}<div data-id="package-install-error"><Notice label={getEmbeddedLabel(error)} kind="error" /></div>{/if}
  </div>
  <svelte:fragment slot="footerRight">
    <Button
      label={existing.length > 0 ? marketplace.string.InstallAnotherInstance : marketplace.string.InstallPackage}
      kind="primary"
      loading={busy}
      disabled={busy || !canInstall}
      on:click={install}
    />
  </svelte:fragment>
</Dialog>
