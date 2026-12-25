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
  import type { GuestStep } from '../../guest-flow'

  export let step: GuestStep

  type Tone = 'accent' | 'negative' | 'positive' | 'neutral'

  const tones: Partial<Record<GuestStep, Tone>> = {
    denied: 'negative',
    removed: 'negative',
    finished: 'positive',
    invalid: 'neutral',
    unavailable: 'neutral',
    left: 'neutral'
  }

  const shapes: Partial<Record<GuestStep, string>> = {
    scheduled: 'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15M10 5.5V10l3 2',
    denied: 'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15M4.7 15.3 15.3 4.7',
    removed: 'M12 3.5h4.5v13H12M8.5 6.5 5 10l3.5 3.5M5 10h8',
    left: 'M8 3.5H3.5v13H8M13 6.5l3.5 3.5-3.5 3.5M16.5 10h-8',
    finished: 'm4.5 10.5 3.5 3.5 7.5-8',
    invalid: 'M8.5 6H6a4 4 0 0 0 0 8h2.5M11.5 6H14a4 4 0 0 1 0 8h-2.5M4 3l12 14',
    unavailable: 'M10 5.5v5M10 13.5v.5M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15',
    elsewhere: 'M2.5 5.5h10v8h-10zM7 5.5v-2h10.5v8h-5'
  }

  $: tone = tones[step] ?? 'accent'
  $: shape = shapes[step]
</script>

<div class="icon {tone}" aria-hidden="true">
  {#if shape !== undefined}
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d={shape} stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  {:else}
    <span class="dot" /><span class="dot" /><span class="dot" />
  {/if}
</div>

<style lang="scss">
  .icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    gap: 0.1875rem;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 50%;

    &.accent {
      color: var(--primary-button-default);
      background-color: rgba(51, 100, 226, 0.12);
    }
    &.negative {
      color: var(--theme-state-negative-color);
      background-color: var(--theme-state-negative-background-color);
    }
    &.positive {
      color: var(--theme-state-positive-color);
      background-color: var(--theme-state-positive-background-color);
    }
    &.neutral {
      color: var(--theme-content-color);
      background-color: rgba(120, 130, 150, 0.16);
    }
  }
  .dot {
    width: 0.3125rem;
    height: 0.3125rem;
    background-color: currentColor;
    border-radius: 50%;
    animation: wait 1.5s ease-in-out infinite;

    &:nth-child(2) {
      animation-delay: 0.2s;
    }
    &:nth-child(3) {
      animation-delay: 0.4s;
    }
  }
  @keyframes wait {
    0%,
    60%,
    100% {
      opacity: 0.3;
    }
    30% {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot {
      animation: none;
    }
  }
</style>
