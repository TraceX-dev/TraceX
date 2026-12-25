<!--
//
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
//
-->
<script lang="ts">
  import { getMetadata } from '@hcengineering/platform'
  import { Label, Popup } from '@hcengineering/ui'
  import workbench from '@hcengineering/workbench'
  import { DisconnectReason, RoomEvent } from 'livekit-client'
  import { onDestroy, onMount } from 'svelte'

  import { createGuestApi } from '../../guest-api'
  import {
    GuestFlow,
    parseInviteFragment,
    type DisconnectCause,
    type GuestMedia,
    type GuestView
  } from '../../guest-flow'
  import love from '../../plugin'
  import { liveKitClient, lk } from '../../utils'
  import GuestJoinForm from './GuestJoinForm.svelte'
  import GuestNotice from './GuestNotice.svelte'
  import GuestRoom from './GuestRoom.svelte'

  const flow = new GuestFlow({
    api: createGuestApi(getMetadata(love.metadata.ServiceEndpoint) ?? ''),
    storage: sessionStorage,
    connect,
    disconnect,
    onChange: (value) => {
      view = value
    }
  })

  let view: GuestView = flow.view

  async function connect (wsUrl: string, token: string, media: GuestMedia): Promise<void> {
    if (liveKitClient.currentMediaSession !== undefined) await disconnect()
    await liveKitClient.connect(wsUrl, token, true, media)
    if (lk.state !== 'connected') throw new Error('The connection was closed at once')
  }

  async function disconnect (): Promise<void> {
    try {
      await liveKitClient.disconnect()
    } catch (err) {
      console.error('Failed to leave the meeting', err)
    }
  }

  function getDisconnectCause (reason: DisconnectReason | undefined): DisconnectCause {
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) return 'replaced'
    if (reason === DisconnectReason.CLIENT_INITIATED) return 'closed'
    return 'lost'
  }

  function onDisconnected (reason?: DisconnectReason): void {
    void flow.disconnected(getDisconnectCause(reason))
  }

  /** Read the invite and take it out of the address bar, so it is not seen on a shared screen or copied with the address. */
  function takeInvite (): string | undefined {
    const invite = parseInviteFragment(window.location.hash)
    if (window.location.hash !== '') {
      history.replaceState(history.state, '', window.location.pathname + window.location.search)
    }
    return invite
  }

  async function onHashChange (): Promise<void> {
    const invite = takeInvite()
    if (invite !== undefined) await flow.openLink(invite)
  }

  onMount(() => {
    lk.on(RoomEvent.Disconnected, onDisconnected)
    void flow.start(takeInvite())
  })

  onDestroy(() => {
    lk.off(RoomEvent.Disconnected, onDisconnected)
    flow.stop()
    void disconnect()
  })
</script>

<svelte:window on:hashchange={onHashChange} />

<div class="guest-page">
  {#if view.step === 'meeting'}
    <GuestRoom {flow} media={view.media} />
  {:else}
    <div class="header">
      <Label
        label={love.string.GuestPageTitle}
        params={{ platform: getMetadata(workbench.metadata.PlatformTitle) ?? 'TraceX' }}
      />
    </div>
    <div class="content">
      {#if view.step === 'form'}
        <GuestJoinForm {flow} {view} />
      {:else}
        <GuestNotice {flow} {view} />
      {/if}
    </div>
  {/if}
</div>
<Popup />

<style lang="scss">
  .guest-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    color: var(--theme-content-color);
    background-color: var(--theme-bg-color);
  }
  .header {
    flex-shrink: 0;
    padding: 1.25rem 2rem;
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
  }
  .content {
    display: flex;
    flex-grow: 1;
    min-height: 0;
    padding: 0 1rem 2rem;
    overflow-y: auto;
  }
</style>
