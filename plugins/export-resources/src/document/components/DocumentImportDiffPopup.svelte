<!--
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import exportPlugin from '@hcengineering/export'
  import { type IntlString } from '@hcengineering/platform'
  import { type MarkupNode } from '@hcengineering/text'
  import { MarkupDiffViewer } from '@hcengineering/text-editor-resources'
  import ui, { Button, Label, Scroller } from '@hcengineering/ui'
  import { type DocumentImportWarning } from '../actions'

  // Current document content (before) and imported candidate (after).
  export let current: MarkupNode
  export let candidate: MarkupNode
  // What the conversion left out or degraded; shown above the diff, which cannot show it.
  export let warnings: DocumentImportWarning[] = []

  const warningLabels: Record<string, IntlString> = {
    'missing-text': exportPlugin.string.ImportWarningMissingText,
    unverified: exportPlugin.string.ImportWarningUnverified,
    'hidden-text': exportPlugin.string.ImportWarningHiddenText,
    formula: exportPlugin.string.ImportWarningFormula,
    'header-footer': exportPlugin.string.ImportWarningHeaderFooter,
    comments: exportPlugin.string.ImportWarningComments,
    'heading-numbers': exportPlugin.string.ImportWarningHeadingNumbers,
    unsupported: exportPlugin.string.ImportWarningUnsupported
  }
  $: knownWarnings = warnings.filter((warning) => warningLabels[warning.code] !== undefined)

  const dispatch = createEventDispatcher()
</script>

<div class="docx-import-popup antiPopup">
  <div class="header"><Label label={exportPlugin.string.ReviewDocumentContentChanges} /></div>
  {#if knownWarnings.length > 0}
    <div class="warnings">
      <div class="warnings-title"><Label label={exportPlugin.string.ImportWarningsTitle} /></div>
      <ul>
        {#each knownWarnings as warning}
          <li>
            <Label
              label={warningLabels[warning.code]}
              params={{
                count: warning.count,
                details: (warning.details ?? []).map((detail) => `«${detail}»`).join(', ')
              }}
            />
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  <Scroller>
    <div class="diff">
      <MarkupDiffViewer content={candidate} comparedVersion={current} />
    </div>
  </Scroller>
  <div class="footer">
    <Button label={ui.string.Cancel} on:click={() => dispatch('close', false)} />
    <Button
      label={exportPlugin.string.ApplyDocumentContentChanges}
      kind={'primary'}
      on:click={() => dispatch('close', true)}
    />
  </div>
</div>

<style lang="scss">
  .docx-import-popup {
    display: flex;
    flex-direction: column;
    width: 40rem;
    max-width: 90vw;
    height: 40rem;
    max-height: 80vh;
  }
  .header {
    padding: 1rem;
    font-weight: 500;
    border-bottom: 1px solid var(--theme-divider-color);
  }
  .warnings {
    padding: 0.75rem 1rem;
    border-bottom: 1px solid var(--theme-divider-color);

    ul {
      margin: 0.25rem 0 0;
      padding-left: 1.25rem;
    }
  }
  .warnings-title {
    font-weight: 500;
    color: var(--theme-warning-color);
  }
  .diff {
    padding: 1rem;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    padding: 1rem;
    border-top: 1px solid var(--theme-divider-color);
  }
</style>
