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
  import { Label, ModernButton, themeStore, ticker } from '@hcengineering/ui'

  import { GUEST_NAME_MAX_LENGTH, type GuestFlow, type GuestView } from '../../guest-flow'
  import { formatStartTime } from '../../guest-list'
  import love from '../../plugin'
  import GuestMediaPreview from './GuestMediaPreview.svelte'
  import GuestProblemLabel from './GuestProblemLabel.svelte'

  export let flow: GuestFlow
  export let view: GuestView

  let name = view.name
  let accepted = false

  $: meeting = view.meeting
  $: isActive = meeting?.meetingStatus === 'active'
  $: startTime =
    meeting?.scheduledOn !== undefined ? formatStartTime(meeting.scheduledOn, $ticker, $themeStore.language) : undefined
  $: canAsk = accepted && name.trim() !== '' && !view.busy

  function ask (): void {
    if (canAsk) void flow.ask(name)
  }
</script>

<div class="join">
  <GuestMediaPreview
    {name}
    media={view.media}
    on:change={(evt) => {
      flow.setMedia(evt.detail)
    }}
  />

  <form on:submit|preventDefault={ask} data-id="guest-page-form">
    <div>
      <div class="hint"><Label label={love.string.GuestPageInvitedBy} /></div>
      <h1>{meeting?.organization ?? ''}</h1>
      <div class="state">
        <span class="dot" class:active={isActive} />
        <Label label={isActive ? love.string.GuestPageActive : love.string.GuestPageNotStarted} />
        {#if startTime !== undefined}
          · <Label label={love.string.GuestPageStartsAt} params={{ time: startTime }} />
        {/if}
      </div>
    </div>

    <div>
      <label class="hint" for="guest-name"><Label label={love.string.GuestPageName} /></label>
      <input id="guest-name" type="text" autocomplete="name" maxlength={GUEST_NAME_MAX_LENGTH} bind:value={name} />
      <div class="hint"><Label label={love.string.GuestPageNameHint} /></div>
    </div>

    <div class="recording">
      <div class="title"><span class="dot recorded" /><Label label={love.string.GuestPageRecording} /></div>
      <div class="hint"><Label label={love.string.GuestPageRecordingInfo} /></div>
      <label class="consent">
        <input type="checkbox" data-id="guest-page-consent" bind:checked={accepted} />
        <span><Label label={love.string.GuestPageConsent} /></span>
      </label>
    </div>

    {#if view.problem !== undefined}
      <GuestProblemLabel problem={view.problem} />
    {/if}

    <div class="submit">
      <ModernButton
        label={love.string.GuestPageAsk}
        kind={'primary'}
        size={'large'}
        disabled={!canAsk}
        loading={view.busy}
        dataId={'guest-page-ask'}
        on:click={ask}
      />
      <div class="hint"><Label label={love.string.GuestPageAskHint} /></div>
    </div>
  </form>
</div>

<style lang="scss">
  .join {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 2rem 3.5rem;
    width: 100%;
    margin: auto;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    width: 25rem;
    max-width: 100%;
  }
  h1 {
    margin: 0.25rem 0 0.5rem;
    font-weight: 500;
    font-size: 1.5rem;
    line-height: 1.875rem;
    color: var(--theme-caption-color);
    overflow-wrap: anywhere;
  }
  .hint {
    display: block;
    font-size: 0.8125rem;
    line-height: 1.1875rem;
    color: var(--theme-dark-color);
  }
  .state {
    color: var(--theme-content-color);
  }
  .dot {
    display: inline-block;
    flex-shrink: 0;
    width: 0.5rem;
    height: 0.5rem;
    margin-right: 0.375rem;
    border-radius: 50%;
    background-color: var(--theme-darker-color);

    &.active {
      background-color: var(--theme-won-color);
    }
    &.recorded {
      background-color: var(--theme-error-color);
    }
  }
  input[type='text'] {
    box-sizing: border-box;
    width: 100%;
    height: 2.5rem;
    margin: 0.375rem 0;
    padding: 0 0.75rem;
    color: var(--theme-caption-color);
    background-color: var(--theme-comp-header-color);
    border: 1px solid var(--theme-button-border);
    border-radius: 0.5rem;

    &:focus {
      border-color: var(--primary-button-default);
      outline: none;
    }
  }
  .recording {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.875rem;
    background-color: var(--theme-comp-header-color);
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
  }
  .title {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
  .consent {
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    line-height: 1.1875rem;
    color: var(--theme-caption-color);
    cursor: pointer;

    input {
      flex-shrink: 0;
      width: 1.125rem;
      height: 1.125rem;
      margin: 0;
      accent-color: var(--primary-button-default);
    }
  }
  .submit {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.5rem;
    text-align: center;
  }
</style>
