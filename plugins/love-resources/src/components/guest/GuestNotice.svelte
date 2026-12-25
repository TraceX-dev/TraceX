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
  import type { IntlString } from '@hcengineering/platform'
  import { Label, ModernButton, themeStore, ticker1 } from '@hcengineering/ui'

  import { formatStartTime, getMinutesLeft } from '../../guest-list'
  import { ASK_AGAIN_MS, type GuestFlow, type GuestProblem, type GuestStep, type GuestView } from '../../guest-flow'
  import love from '../../plugin'
  import GuestProblemLabel from './GuestProblemLabel.svelte'
  import GuestStepIcon from './GuestStepIcon.svelte'

  export let flow: GuestFlow
  export let view: GuestView

  interface Notice {
    title?: IntlString
    text?: IntlString
    button?: IntlString
    action?: () => Promise<void>
    primary?: boolean
  }

  const notices: Record<Exclude<GuestStep, 'form' | 'meeting'>, Notice> = {
    loading: {},
    connecting: {
      title: love.string.GuestPageConnecting,
      button: love.string.LeaveRoom,
      action: async () => {
        await flow.leave()
      }
    },
    unavailable: {
      title: love.string.GuestPageUnavailable,
      text: love.string.GuestPageUnavailableInfo,
      button: love.string.GuestPageRetry,
      action: async () => {
        await flow.retry()
      }
    },
    scheduled: {
      title: love.string.GuestPageNotStarted,
      text: love.string.GuestPageScheduledInfo,
      button: love.string.GuestPageCancelRequest,
      action: async () => {
        await flow.cancel()
      }
    },
    waiting: {
      title: love.string.GuestPageWaiting,
      text: love.string.GuestPageWaitingInfo,
      button: love.string.GuestPageCancelRequest,
      action: async () => {
        await flow.cancel()
      }
    },
    denied: {
      title: love.string.GuestPageDenied,
      text: love.string.GuestPageDeniedInfo,
      button: love.string.GuestPageAskAgain,
      action: async () => {
        await flow.askAgain()
      }
    },
    left: {
      title: love.string.GuestPageLeft,
      text: love.string.GuestPageLeftInfo,
      button: love.string.GuestPageReturn,
      primary: true,
      action: async () => {
        await flow.rejoin()
      }
    },
    elsewhere: {
      title: love.string.GuestPageElsewhere,
      text: love.string.GuestPageElsewhereInfo,
      button: love.string.GuestPageContinueHere,
      primary: true,
      action: async () => {
        await flow.rejoin()
      }
    },
    removed: { title: love.string.GuestPageRemoved, text: love.string.GuestPageRemovedInfo },
    finished: { title: love.string.GuestPageFinished, text: love.string.GuestPageFinishedInfo },
    invalid: { title: love.string.GuestPageInvalid, text: love.string.GuestPageInvalidInfo }
  }

  let problem: GuestProblem | undefined

  $: notice = view.step === 'form' || view.step === 'meeting' ? {} : notices[view.step]
  $: problem = view.problem
  $: secondsLeft = Math.ceil(Math.min(Math.max(0, (view.askAgainOn ?? 0) - $ticker1), ASK_AGAIN_MS) / 1000)
  $: scheduledOn = view.step === 'scheduled' ? view.meeting?.scheduledOn : undefined
  $: minutesLeft = getMinutesLeft(scheduledOn, $ticker1 + view.clockShift)
  $: startTime = scheduledOn !== undefined ? formatStartTime(scheduledOn, $ticker1, $themeStore.language) : undefined
</script>

<div class="notice" data-id="guest-page-{view.step}" role="status">
  <GuestStepIcon step={view.step} />
  {#if notice.title !== undefined}
    <h1><Label label={notice.title} /></h1>
  {/if}
  {#if startTime !== undefined}
    <div class="start">
      <Label label={love.string.GuestPageStartsAt} params={{ time: startTime }} />
      {#if minutesLeft !== undefined}
        · <Label label={love.string.StartsInMinutes} params={{ count: minutesLeft }} />
      {/if}
    </div>
  {/if}
  {#if notice.text !== undefined}
    <p><Label label={notice.text} /></p>
  {/if}
  {#if problem !== undefined}
    <GuestProblemLabel {problem} />
  {/if}
  {#if secondsLeft > 0}
    <p><Label label={love.string.GuestPageAskAgainIn} params={{ count: secondsLeft }} /></p>
  {:else if notice.button !== undefined}
    <ModernButton
      label={notice.button}
      kind={notice.primary === true ? 'primary' : 'secondary'}
      size={'medium'}
      dataId={'guest-page-action'}
      on:click={() => {
        void notice.action?.()
      }}
    />
  {/if}
  {#if view.meeting !== undefined && view.step !== 'invalid' && view.step !== 'loading'}
    <div class="organization">
      <Label label={love.string.GuestPageOrganization} params={{ name: view.meeting.organization }} />
    </div>
  {/if}
</div>

<style lang="scss">
  .notice {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.75rem;
    width: 100%;
    max-width: 28rem;
    margin: auto;
    padding: 1.5rem;
    background-color: var(--theme-comp-header-color);
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.75rem;
  }
  h1 {
    margin: 0;
    font-weight: 500;
    font-size: 1.125rem;
    color: var(--theme-caption-color);
  }
  p {
    margin: 0;
    line-height: 1.25rem;
    color: var(--theme-dark-color);
  }
  .start {
    color: var(--theme-caption-color);
  }
  .organization {
    width: 100%;
    padding-top: 0.75rem;
    font-size: 0.8125rem;
    color: var(--theme-dark-color);
    border-top: 1px solid var(--theme-divider-color);
    overflow-wrap: anywhere;
  }
</style>
