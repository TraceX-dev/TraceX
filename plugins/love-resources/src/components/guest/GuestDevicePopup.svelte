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
  import { getMediaDevices } from '@hcengineering/media'
  import media from '@hcengineering/media-resources/src/plugin'
  import { Component, Loading } from '@hcengineering/ui'

  export let kind: 'camera' | 'microphone'
</script>

<div class="antiPopup device-popup">
  {#await getMediaDevices(kind === 'microphone', kind === 'camera')}
    <div class="p-4"><Loading /></div>
  {:then mediaInfo}
    {#if kind === 'camera'}
      <Component is={media.component.MediaPopupCamSelector} props={{ mediaInfo, expanded: true }} />
    {:else}
      <Component is={media.component.MediaPopupMicSelector} props={{ mediaInfo, expanded: true }} />
      <Component is={media.component.MediaPopupSpkSelector} props={{ mediaInfo, expanded: true }} />
    {/if}
  {/await}
</div>

<style lang="scss">
  .device-popup {
    width: 20rem;
  }
</style>
