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
  import { IconUpOutline, Label, ModernButton, SplitButton, eventToHTMLElement, showPopup } from '@hcengineering/ui'
  import { state, toggleCamState, toggleMicState } from '@hcengineering/media-resources'
  import { type Participant, RoomEvent, Track, type TrackPublication } from 'livekit-client'
  import { onDestroy, onMount } from 'svelte'

  import type { GuestFlow, GuestMedia } from '../../guest-flow'
  import love from '../../plugin'
  import { isRecording, isTranscription, lk } from '../../utils'
  import ScreenSharingView from '../meeting/ScreenSharingView.svelte'
  import GuestAudio from './GuestAudio.svelte'
  import GuestDevicePopup from './GuestDevicePopup.svelte'
  import GuestParticipantsListView from './GuestParticipantsListView.svelte'

  export let flow: GuestFlow
  export let media: GuestMedia

  let sharing = false
  let count = 1
  let stageWidth = 0
  let stageHeight = 0

  $: microphoneOn = $state.microphone?.enabled === true
  $: cameraOn = $state.camera?.enabled === true
  $: longSide = Math.min(Math.ceil(Math.sqrt(count)), 8)
  $: columns = stageHeight > stageWidth ? Math.ceil(count / longSide) : longSide
  $: rows = Math.ceil(count / columns)
  $: gridStyle = sharing
    ? ''
    : `grid-template-columns: repeat(${columns}, 1fr); aspect-ratio: ${columns * 16} / ${rows * 9};`

  function toggleMicrophone (): void {
    flow.setMedia({ ...media, microphone: !microphoneOn })
    toggleMicState()
  }

  function toggleCamera (): void {
    flow.setMedia({ ...media, camera: !cameraOn })
    toggleCamState()
  }

  /** A guest who was muted by a member stays muted after a reload of the page or a new connection. */
  function onTrackMuted (publication: TrackPublication, participant: Participant): void {
    if (!participant.isLocal || flow.view.step !== 'meeting') return
    if (publication.source === Track.Source.Microphone) flow.setMedia({ ...media, microphone: false })
    if (publication.source === Track.Source.Camera) flow.setMedia({ ...media, camera: false })
  }

  onMount(() => {
    lk.on(RoomEvent.TrackMuted, onTrackMuted)
  })

  onDestroy(() => {
    lk.off(RoomEvent.TrackMuted, onTrackMuted)
  })

  function chooseDevice (kind: 'camera' | 'microphone', event: MouseEvent): void {
    showPopup(GuestDevicePopup, { kind }, eventToHTMLElement(event))
  }
</script>

<div class="room" data-id="guest-page-meeting">
  {#if $isRecording || $isTranscription}
    <div class="recording" role="status">
      <span class="dot" />
      <Label label={$isRecording ? love.string.GuestPageRecordingNow : love.string.GuestPageTranscribingNow} />
    </div>
  {/if}
  <div class="stage" class:sharing bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
    <div class="screen"><ScreenSharingView bind:hasActiveTrack={sharing} /></div>
    <div class="participants" style={gridStyle}>
      <GuestParticipantsListView
        on:participantsCount={(evt) => {
          count = Math.max(1, evt.detail)
        }}
      />
    </div>
  </div>
  <div class="controls">
    <GuestAudio />
    <SplitButton
      size={'large'}
      icon={microphoneOn ? love.icon.MicEnabled : love.icon.MicDisabled}
      showTooltip={{ label: microphoneOn ? love.string.Mute : love.string.UnMute }}
      action={toggleMicrophone}
      secondIcon={IconUpOutline}
      secondAction={(event) => {
        chooseDevice('microphone', event)
      }}
      separate
    />
    <SplitButton
      size={'large'}
      icon={cameraOn ? love.icon.CamEnabled : love.icon.CamDisabled}
      showTooltip={{ label: cameraOn ? love.string.StopVideo : love.string.StartVideo }}
      action={toggleCamera}
      secondIcon={IconUpOutline}
      secondAction={(event) => {
        chooseDevice('camera', event)
      }}
      separate
    />
    <ModernButton
      icon={love.icon.LeaveRoom}
      label={love.string.LeaveRoom}
      kind={'negative'}
      size={'large'}
      dataId={'guest-page-leave'}
      on:click={() => {
        void flow.leave()
      }}
    />
  </div>
</div>

<style lang="scss">
  .room {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }
  .recording {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 0.5rem 1rem 0;
    color: var(--theme-caption-color);
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background-color: var(--theme-error-color);
  }
  .stage {
    display: flex;
    flex-grow: 1;
    align-items: center;
    justify-content: center;
    min-height: 0;
    padding: 1rem;

    &:not(.sharing) {
      .screen {
        display: none;
      }
      .participants {
        display: grid;
        grid-auto-rows: 1fr;
        align-items: center;
        justify-content: center;
        gap: 1rem;
        max-width: 100%;
        height: 100%;
        max-height: 100%;
      }
    }
    &.sharing {
      gap: 1rem;

      .screen {
        position: relative;
        display: flex;
        flex-grow: 1;
        align-items: center;
        justify-content: center;
        min-width: 0;
        height: 100%;
      }
      .participants {
        display: flex;
        flex-direction: column;
        flex-shrink: 0;
        gap: 0.5rem;
        width: 15rem;
        max-width: 30%;
        height: 100%;
        overflow-y: auto;
      }
    }
  }
  .controls {
    display: flex;
    flex-shrink: 0;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
    border-top: 1px solid var(--theme-divider-color);
  }
</style>
