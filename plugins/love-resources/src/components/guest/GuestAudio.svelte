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
  import { ModernButton } from '@hcengineering/ui'
  import { type RemoteTrack, RoomEvent, Track } from 'livekit-client'
  import { onDestroy, onMount } from 'svelte'

  import love from '../../plugin'
  import { lk } from '../../utils'

  let container: HTMLDivElement
  let blocked = false

  function attach (track: RemoteTrack): void {
    if (track.kind !== Track.Kind.Audio) return
    // eslint-disable-next-line svelte/no-dom-manipulating -- the container only holds elements created by the media client
    container.appendChild(track.attach())
  }

  function detach (track: RemoteTrack): void {
    if (track.kind !== Track.Kind.Audio) return
    for (const element of track.detach()) element.remove()
  }

  function updateBlocked (): void {
    blocked = !lk.canPlaybackAudio
  }

  async function startAudio (): Promise<void> {
    try {
      await lk.startAudio()
    } catch (err) {
      console.warn('The browser does not play the sound of the meeting yet', err)
    }
    updateBlocked()
  }

  onMount(() => {
    for (const participant of lk.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (publication.track !== undefined) attach(publication.track)
      }
    }
    lk.on(RoomEvent.TrackSubscribed, attach)
    lk.on(RoomEvent.TrackUnsubscribed, detach)
    lk.on(RoomEvent.AudioPlaybackStatusChanged, updateBlocked)
    void startAudio()
  })

  onDestroy(() => {
    lk.off(RoomEvent.TrackSubscribed, attach)
    lk.off(RoomEvent.TrackUnsubscribed, detach)
    lk.off(RoomEvent.AudioPlaybackStatusChanged, updateBlocked)
  })
</script>

<div bind:this={container} class="tracks" />
{#if blocked}
  <ModernButton label={love.string.GuestPageEnableSound} kind={'primary'} size={'medium'} on:click={startAudio} />
{/if}

<style lang="scss">
  .tracks {
    display: none;
  }
</style>
