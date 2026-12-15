<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2022, 2023, 2024 Hardcore Engineering Inc.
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
  import {
    showPopup,
    resizeObserver,
    deviceOptionsStore as deviceInfo,
    findDocScope,
    type DocScope,
    type DocScopeStore,
    type PopupResult
  } from '@hcengineering/ui'
  import { type GuestPeopleScope } from '@hcengineering/contact'
  import { Ref, Class, Doc } from '@hcengineering/core'
  import { getClient, getGuestPeopleScope } from '@hcengineering/presentation'
  import { type Editor } from '@tiptap/core'
  import { onDestroy, onMount } from 'svelte'
  import { type EditorContext, editorContextPluginKey } from './extension/editorContext'
  import MentionPopup from './MentionPopup.svelte'
  import DummyPopup from './DummyPopup.svelte'

  export let docClass: Ref<Class<Doc>> | undefined = undefined
  export let query: string = ''
  export let multipleMentions: boolean = false
  export let clientRect: () => ClientRect
  export let command: (props: any) => void
  export let close: () => void
  export let editor: Editor | undefined = undefined

  // People suggested to guests are narrowed to the place the editor is in: the closest scope declared around
  // the editor (see `provideDocScope`), otherwise the object the editor itself is bound to.
  // The list is mounted outside of the editor, so the scope is found by the editor element.
  $: editorContext = editor !== undefined ? editorContextPluginKey.getState(editor.state) : undefined
  $: hostScope = getHostScope(editor)
  $: void updatePeopleScope($hostScope, editorContext)

  let peopleScope: GuestPeopleScope | undefined
  // Suggestions wait for the scope, so a guest is not shown everybody for a moment
  let peopleScopeReady = false
  let peopleScopeRequest = 0

  function getHostScope (editor: Editor | undefined): DocScopeStore | undefined {
    try {
      return findDocScope(editor?.view.dom)
    } catch {
      // The view is not mounted
      return undefined
    }
  }

  function getEditorScope (context: EditorContext | undefined): DocScope | undefined {
    if (context?.objectSpace === undefined && context?.objectId === undefined) return undefined
    return { space: context.objectSpace, objectId: context.objectId, objectClass: context.objectClass }
  }

  async function updatePeopleScope (host: DocScope | undefined, context: EditorContext | undefined): Promise<void> {
    const request = ++peopleScopeRequest
    let scope: GuestPeopleScope | undefined
    try {
      scope = await getGuestPeopleScope(getClient(), host ?? getEditorScope(context))
    } catch (err) {
      console.error('Failed to resolve people scope for mentions', err)
    }
    if (request !== peopleScopeRequest) return
    peopleScope = scope
    peopleScopeReady = true
  }

  let popup: HTMLDivElement
  let dummyPopup: PopupResult | undefined

  onMount(() => {
    dummyPopup = showPopup(
      DummyPopup,
      {},
      undefined,
      () => {
        close()
        command(null)
      },
      () => {},
      { overlay: false, category: '' }
    )
  })

  onDestroy(() => {
    dummyPopup?.close()
  })

  function dispatchItem (item: { id: string, label: string, objectclass: string }): void {
    if (item == null) {
      close()
    } else {
      command(item)
    }
  }

  let searchPopup: MentionPopup | undefined

  export function onKeyDown (ev: KeyboardEvent): boolean {
    return searchPopup?.onKeyDown(ev) ?? false
  }

  export function done (): void {}

  function updateStyle (): void {
    const rect = clientRect()
    const wDoc = $deviceInfo.docWidth
    const hDoc = $deviceInfo.docHeight
    let tempStyle = ''
    if (rect.top < hDoc - rect.bottom) {
      // 20rem - 1.75rem
      const maxH: number = hDoc - rect.bottom - 40 >= 480 ? 480 : hDoc - rect.bottom - 40
      tempStyle = `top: calc(${rect.bottom}px + .75rem); max-height: ${maxH}px; `
    } else {
      const maxH: number = rect.top - 40 >= 480 ? 480 : rect.top - 40
      tempStyle = `bottom: calc(${hDoc - rect.top}px + .75rem); max-height: ${maxH}px; `
    }
    if (rect.left + wPopup > wDoc - 16) {
      // 30rem - 1.75rem
      tempStyle += 'right: 1rem;'
    } else {
      tempStyle += `left: ${rect.left}px;`
    }
    style = tempStyle
  }

  let style = 'visibility: hidden'
  $: if (popup !== undefined && popup !== null) {
    updateStyle()
  }

  let wPopup: number = 0
</script>

<svelte:window
  on:resize={() => {
    updateStyle()
  }}
/>
<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="overlay"
  style:z-index={dummyPopup?.layer?.overlay}
  on:click={() => {
    close()
  }}
/>
<div
  bind:this={popup}
  class="completion"
  {style}
  style:z-index={dummyPopup?.layer?.content}
  use:resizeObserver={(element) => {
    wPopup = element.clientWidth
    updateStyle()
  }}
>
  {#if peopleScopeReady}
    <MentionPopup
      bind:this={searchPopup}
      {docClass}
      {peopleScope}
      {query}
      {multipleMentions}
      on:close={(evt) => {
        dispatchItem(evt.detail)
      }}
    />
  {/if}
</div>

<style lang="scss">
  .overlay {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    right: 0;
  }

  .completion {
    position: absolute;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;

    @media screen and (max-width: 480px) {
      position: fixed;
      left: var(--spacing-1);
      width: calc(100vw - var(--spacing-1) * 2);
      max-height: calc(100svh - 2rem);
    }
  }
</style>
