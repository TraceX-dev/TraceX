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
  import { Avatar } from '@hcengineering/contact-resources'
  import { getMediaDevices, getMediaStream, releaseStream, type MediaInfo } from '@hcengineering/media'
  import { eventToHTMLElement, IconUpOutline, Label, showPopup, SplitButton } from '@hcengineering/ui'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'

  import type { GuestMedia } from '../../guest-flow'
  import { getGuestAvatarName } from '../../guest-list'
  import love from '../../plugin'
  import GuestDevicePopup from './GuestDevicePopup.svelte'

  export let name: string
  export let media: GuestMedia

  const dispatch = createEventDispatcher<{ change: GuestMedia }>()

  let devices: MediaInfo | undefined
  let stream: MediaStream | null = null
  let video: HTMLVideoElement | undefined
  let destroyed = false
  let updates = 0

  $: cameraMissing = devices !== undefined && devices.activeCamera === undefined
  $: microphoneMissing = devices !== undefined && devices.activeMicrophone === undefined
  $: cameraOn = media.camera && !cameraMissing
  $: microphoneOn = media.microphone && !microphoneMissing
  $: if (video !== undefined) video.srcObject = stream

  async function readDevices (microphone: boolean, camera: boolean): Promise<MediaInfo | undefined> {
    try {
      return await getMediaDevices(microphone, camera)
    } catch (err) {
      console.warn('Cannot read the list of devices', err)
      return undefined
    }
  }

  /** One request covers both devices; when it fails, one of them may still be available. */
  async function findDevices (): Promise<void> {
    let found = await readDevices(true, true)
    if (found !== undefined && found.activeCamera === undefined && found.activeMicrophone === undefined) {
      const microphone = await readDevices(true, false)
      const camera = await readDevices(false, true)
      found = {
        ...found,
        activeMicrophone: microphone?.activeMicrophone,
        activeCamera: camera?.activeCamera
      }
    }
    if (destroyed) return
    devices = found
    await updateStream()
  }

  async function updateStream (): Promise<void> {
    const update = ++updates
    releaseStream(stream)
    stream = null
    const camera = devices?.activeCamera
    if (!media.camera || camera === undefined) return
    const started = await getMediaStream(camera.deviceId, undefined, { video: true, audio: false })
    if (destroyed || update !== updates) releaseStream(started)
    else stream = started
  }

  function toggleCamera (): void {
    media = { ...media, camera: !cameraOn }
    dispatch('change', media)
    if (media.camera && cameraMissing) void findDevices()
    else void updateStream()
  }

  function toggleMicrophone (): void {
    media = { ...media, microphone: !microphoneOn }
    dispatch('change', media)
    if (media.microphone && microphoneMissing) void findDevices()
  }

  function chooseDevice (kind: 'camera' | 'microphone', event: MouseEvent): void {
    showPopup(GuestDevicePopup, { kind }, eventToHTMLElement(event), () => {
      void findDevices()
    })
  }

  onMount(() => {
    void findDevices()
  })

  onDestroy(() => {
    destroyed = true
    releaseStream(stream)
  })
</script>

<div class="preview">
  {#if stream !== null}
    <video bind:this={video} autoplay muted playsinline disablepictureinpicture />
  {:else}
    <div class="avatar"><Avatar size={'full'} name={getGuestAvatarName(name)} showStatus={false} /></div>
  {/if}
  <div class="states">
    {#if cameraMissing}
      <span><Label label={love.string.CamPermission} /></span>
    {:else if !cameraOn}
      <span><Label label={love.string.GuestPageCameraOff} /></span>
    {/if}
    {#if microphoneMissing}
      <span><Label label={love.string.MicPermission} /></span>
    {/if}
  </div>
  <div class="controls theme-dark">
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
  </div>
</div>

<style lang="scss">
  .preview {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 35rem;
    max-width: 100%;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    background-color: black;
    border-radius: 0.75rem;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transform: scaleX(-1);
  }
  .avatar {
    height: 40%;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 50%;
  }
  .states {
    position: absolute;
    top: 0.75rem;
    left: 0.75rem;
    right: 0.75rem;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;

    span {
      padding: 0.25rem 0.5rem;
      font-size: 0.75rem;
      color: white;
      background: rgba(0, 0, 0, 0.6);
      border-radius: 0.375rem;
    }
  }
  .controls {
    position: absolute;
    bottom: 0.75rem;
    display: flex;
    gap: 0.75rem;
    padding: 0.25rem;
    background-color: var(--theme-popup-color);
    border-radius: 0.75rem;
  }
</style>
