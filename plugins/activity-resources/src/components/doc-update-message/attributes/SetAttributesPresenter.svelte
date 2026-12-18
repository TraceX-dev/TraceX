<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
-->
<script lang="ts">
  import ui, { Icon, Label, IconEdit, Spinner } from '@hcengineering/ui'
  import { AttributeModel } from '@hcengineering/view'
  import activity, {
    DisplayDocUpdateMessage,
    DocAttributeUpdates,
    DocUpdateMessageViewlet
  } from '@hcengineering/activity'
  import { Analytics } from '@hcengineering/analytics'
  import { getClient } from '@hcengineering/presentation'

  import ChangeAttributesTemplate from './ChangeAttributesTemplate.svelte'
  import { AttributeValues, hasValuePlaceholders, loadAttributeValues } from '../../../lazyAttributeValues'
  import { getIsTextType } from '../../../utils'
  import { Ref, Space } from '@hcengineering/core'

  export let viewlet: DocUpdateMessageViewlet | undefined
  export let attributeModel: AttributeModel
  export let values: DocAttributeUpdates['set']
  export let prevValue: any
  export let preview = false
  export let space: Ref<Space> | undefined = undefined
  export let message: DisplayDocUpdateMessage | undefined = undefined

  // The activity feed comes without markup values, they are loaded when the diff is opened.
  let loaded: AttributeValues | undefined
  let isDiffShown = false
  let isLoadingValues = false

  $: isLazy = loaded === undefined && hasValuePlaceholders(values[0], prevValue)
  $: shownValue = loaded !== undefined ? loaded.value : values[0]
  $: shownPrevValue = loaded !== undefined ? loaded.prevValue : prevValue

  async function loadValues (): Promise<void> {
    if (message === undefined || isLoadingValues) return
    isLoadingValues = true
    try {
      const client = getClient()
      loaded = await loadAttributeValues(client.findAll.bind(client), message, {
        value: values[0],
        prevValue
      })
    } catch (err: any) {
      Analytics.handleError(err)
      isDiffShown = false
    } finally {
      isLoadingValues = false
    }
  }

  $: attrViewletConfig = viewlet?.config?.[attributeModel.key]
  $: attributeIcon = attrViewletConfig?.icon ?? attributeModel.icon ?? IconEdit
  $: shownValues = loaded !== undefined ? [loaded.value ?? null] : values
  $: isUnset = shownValues.length > 0 && !shownValues.some((value) => value != null && value !== '')

  $: isTextType = getIsTextType(attributeModel)
  $: isTooLarge =
    isTextType && (shownValue === activity.string.ValueTooLarge || shownPrevValue === activity.string.ValueTooLarge)

  function toggleShowMore (): void {
    isDiffShown = !isDiffShown
    if (isDiffShown && isLazy) {
      void loadValues()
    }
  }
</script>

{#if isUnset}
  <div class="unset row overflow-label">
    <span class="mr-1"><Icon icon={attributeIcon} size="small" /></span>
    <Label label={activity.string.Unset} />
    <span class="lower"><Label label={attributeModel.label} /></span>
  </div>
{:else if isTextType}
  {#if isTooLarge}
    <div class="unset row overflow-label">
      <Label label={activity.string.ValueTooLarge} />
    </div>
  {:else if preview}
    <div class="row overflow-label">
      <span class="mr-1"><Icon icon={attributeIcon} size="small" /></span>
      <Label label={activity.string.Changed} />
      <span class="lower fs-bold overflow-label">
        <Label label={attributeModel.label} />
      </span>
    </div>
  {:else}
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="showMore" on:click={toggleShowMore}>
      <div class="triangle" class:left={!isDiffShown} class:down={isDiffShown} />
      <Label label={isDiffShown ? ui.string.ShowLess : ui.string.ShowMore} />
    </div>
    {#if isDiffShown}
      {#if isLazy}
        <Spinner size="small" />
      {:else}
        <svelte:component
          this={attributeModel.presenter}
          attribute={attributeModel.attribute}
          value={shownValue}
          prevValue={shownPrevValue}
          withShowMore={false}
          showOnlyDiff
        />
      {/if}
    {/if}
  {/if}
{:else}
  <ChangeAttributesTemplate {viewlet} {attributeModel} {values} {preview} {space}>
    <svelte:fragment slot="text">
      <Label label={attributeModel.label} />
      <span class="lower"><Label label={activity.string.Set} /></span>
      <span class="lower"><Label label={activity.string.To} /></span>
    </svelte:fragment>
  </ChangeAttributesTemplate>
{/if}

<style lang="scss">
  .row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--global-primary-TextColor);
  }

  .showMore {
    color: var(--global-primary-LinkColor);
    cursor: pointer;
    display: flex;
    align-items: center;
    font-weight: 500;
    gap: 0.5rem;

    .triangle {
      width: 0;
      height: 0;

      &.left {
        border-top: 0.25rem solid transparent;
        border-bottom: 0.25rem solid transparent;
        border-left: 0.25rem solid var(--global-primary-LinkColor);
        border-right: none;
      }

      &.down {
        border-left: 0.25rem solid transparent;
        border-right: 0.25rem solid transparent;
        border-top: 0.25rem solid var(--global-primary-LinkColor);
        border-bottom: none;
      }
    }

    &:hover {
      color: var(--global-focus-BorderColor);

      .triangle {
        &.left {
          border-left-color: var(--global-focus-BorderColor);
        }

        &.down {
          border-top-color: var(--global-focus-BorderColor);
        }
      }
    }
  }
</style>
