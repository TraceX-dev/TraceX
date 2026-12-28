<!--
  Copyright @ 2024 Hardcore Engineering Inc.
  Copyright © 2026 TraceX SAS.
-->

<script lang="ts">
  import type { Training } from '@hcengineering/training'
  import TrainingPresenter from './TrainingPresenter.svelte'

  export let training: Training
</script>

<div class="flex-row-center no-word-wrap" data-id="training-panel-title">
  <div class="flex-row-center flex-gap-1-5">
    <TrainingPresenter value={training} disabled accent />

    {#if $$slots.extra}
      <span>•</span>
      <slot name="extra" />
    {/if}

    {#if $$slots.state}
      <span>•</span>
      <slot name="state" />
    {/if}
  </div>
</div>
