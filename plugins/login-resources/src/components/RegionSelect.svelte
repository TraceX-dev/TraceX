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
  import { Theme } from '@hcengineering/theme'
  import { Button, Label, ModernRadioButton, StylishEdit } from '@hcengineering/ui'
  import login from '../plugin'
  import { findRegionByLink, type LoginRegion } from '../regions'
  import TraceXLogo from './icons/TraceXLogo.svelte'

  export let regions: LoginRegion[]
  export let selectedId: string
  export let select: (id: string, inviteLink?: string) => Promise<void>

  let inviteLink: string = ''
  let inProgress: boolean = false

  $: hasLink = inviteLink.trim() !== ''
  $: linkRegion = findRegionByLink(inviteLink, regions)
  $: canProceed = !inProgress && (!hasLink || linkRegion !== undefined)
  $: if (linkRegion !== undefined) {
    selectedId = linkRegion.id
  }

  async function proceed (): Promise<void> {
    if (!canProceed) return
    inProgress = true
    try {
      await select(selectedId, linkRegion !== undefined ? inviteLink : undefined)
    } catch (err) {
      console.error('Failed to select the region', err)
      inProgress = false
    }
  }
</script>

<Theme>
  <div class="region-select">
    <div class="drag-area" />
    <TraceXLogo />
    <form class="card" on:submit|preventDefault={proceed}>
      <div class="title"><Label label={login.string.SelectRegion} /></div>
      <div class="description"><Label label={login.string.SelectRegionDescription} /></div>
      <div class="flex-col flex-gap-4">
        {#each regions as region (region.id)}
          <ModernRadioButton
            id={`region-${region.id}`}
            label={region.title}
            value={region.id}
            disabled={linkRegion !== undefined}
            bind:group={selectedId}
          >
            <div class="description">{region.server.replace('https://', '')}</div>
          </ModernRadioButton>
        {/each}
      </div>
      <StylishEdit label={login.string.InviteLinkForRegion} id="region-invite-link" bind:value={inviteLink} />
      {#if hasLink && linkRegion === undefined}
        <div class="error"><Label label={login.string.UnknownRegionLink} /></div>
      {/if}
      <Button
        label={login.string.Proceed}
        kind={'primary'}
        size={'x-large'}
        width={'100%'}
        disabled={!canProceed}
        loading={inProgress}
        on:click={proceed}
      />
    </form>
  </div>
</Theme>

<style lang="scss">
  .region-select {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1.75rem;
    width: 100%;
    height: calc(100vh - var(--huly-top-indent, 0rem));
    padding: 2rem 1rem;
    box-sizing: border-box;
    background-color: var(--theme-bg-color);
  }

  .drag-area {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2rem;
    -webkit-app-region: drag;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    width: 100%;
    max-width: 30rem;
    padding: 2rem;
    box-sizing: border-box;
    border-radius: 1rem;
    background-color: var(--theme-comp-header-color);
    border: 1px solid var(--theme-button-border);
    box-shadow: var(--theme-popup-shadow);
  }

  .title {
    font-weight: 600;
    font-size: 1.5rem;
    color: var(--theme-caption-color);
  }

  .description {
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }

  .error {
    font-size: 0.8125rem;
    color: var(--theme-error-color);
  }
</style>
