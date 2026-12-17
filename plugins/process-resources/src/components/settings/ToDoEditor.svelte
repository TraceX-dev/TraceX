<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
-->
<script lang="ts">
  import contact from '@hcengineering/contact'
  import core from '@hcengineering/core'
  import { getAttributeEditor, getAttributePresenterClass, getClient } from '@hcengineering/presentation'
  import type { AnySvelteComponent } from '@hcengineering/ui'
  import { getContext, getMockAttribute } from '../../utils'
  import ProcessAttribute from '../ProcessAttribute.svelte'
  import { parseContext, Process, ProcessToDo, Step, UserResult } from '@hcengineering/process'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../../plugin'
  import ParamsEditor from './ParamsEditor.svelte'
  import { Label, Toggle } from '@hcengineering/ui'
  import ResultsEditor from './ResultsEditor.svelte'

  export let process: Process
  export let step: Step<ProcessToDo>

  let params = step.params

  const dispatch = createEventDispatcher()

  function changeParams (e: CustomEvent<any>): void {
    if (e.detail !== undefined) {
      params = e.detail
      ;(step.params as any) = params
      dispatch('change', step)
    }
  }

  function changeResults (e: CustomEvent<UserResult[]>): void {
    if (e.detail !== undefined) {
      step.results = e.detail
      dispatch('change', step)
    }
  }

  const keys = ['title', 'description', 'dueDate']
  const client = getClient()
  const userType = {
    label: core.string.Array,
    _class: core.class.ArrOf,
    of: {
      label: core.string.Ref,
      _class: core.class.RefTo,
      to: contact.mixin.Employee
    }
  }
  const attribute = getMockAttribute(plugin.class.ProcessToDo, plugin.string.ToDoAssignees, userType)
  const presenterClass = getAttributePresenterClass(client.getHierarchy(), attribute.type)
  $: context = getContext(client, process, presenterClass.attrClass, 'object', undefined, true)
  $: userValue =
    typeof params.user === 'string' && parseContext(params.user) === undefined ? [params.user] : params.user
  let editor: AnySvelteComponent | undefined
  void getAttributeEditor(client, plugin.class.ProcessToDo, { attr: attribute, key: 'user' })
    .then((value) => {
      editor = value
    })
    .catch((error: unknown) => {
      console.error('Failed to load process assignee editor', error)
    })

  function changeUsers (e: CustomEvent<ProcessToDo['user'][] | string | undefined>): void {
    Object.assign(params, { user: e.detail })
    step.params = params
    dispatch('change', step)
  }

  $: contextValue = typeof params.user === 'string' ? parseContext(params.user) : undefined
  $: userContext = contextValue?.type === 'attribute'

  $: if (!userContext && params.field) {
    delete (params as any).field
    step.params = params
    dispatch('change', step)
  }

  function toggleField (e: CustomEvent<boolean>): void {
    if (e.detail) {
      if (contextValue?.type === 'attribute') {
        params.field = contextValue.key
      }
    } else {
      delete (params as any).field
    }
    step.params = params
    dispatch('change', step)
  }
  $: completeAll = params.completionMode === 'all'
  $: if (
    completeAll &&
    ((step.results?.length ?? 0) > 0 || params.askRequired === true || params.askAllFields === true)
  ) {
    clearResults()
  }

  function clearResults (): void {
    step.results = []
    params.askRequired = false
    params.askAllFields = false
    step.params = params
    dispatch('change', step)
  }

  function changeRequestedFields (mode: 'required' | 'all', on: boolean): void {
    params.askRequired = on && mode === 'required'
    params.askAllFields = on && mode === 'all'
    step.params = params
    dispatch('change', step)
  }
</script>

<ParamsEditor _class={plugin.class.ProcessToDo} {process} {keys} {params} on:change={changeParams} />
<div class="grid">
  <ProcessAttribute
    {process}
    {context}
    {editor}
    {attribute}
    {presenterClass}
    value={userValue}
    masterTag={process.masterTag}
    allowArray={true}
    on:change={changeUsers}
  />
  <Label label={plugin.string.ToDoCompleteAll} />
  <Toggle
    on={completeAll}
    on:change={(e) => {
      params.completionMode = e.detail ? 'all' : 'any'
      step.params = params
      dispatch('change', step)
    }}
  />
  <span />
  <Label label={completeAll ? plugin.string.ToDoCompleteAllHint : plugin.string.ToDoCompleteAnyHint} />
</div>
<div class="divider" />
<div class="grid">
  <div>
    <Label label={plugin.string.Rollback} />
  </div>
  <Toggle
    on={params.withRollback ?? true}
    on:change={(e) => {
      params.withRollback = e.detail
      step.params = params
      dispatch('change', step)
    }}
  />
</div>
<div class="grid">
  <div>
    <Label label={plugin.string.SyncWithField} />
  </div>
  <Toggle disabled={!userContext} on={params.field !== undefined} on:change={toggleField} />
</div>
{#if !completeAll}
  <div class="grid">
    <div>
      <Label label={plugin.string.AskRequired} />
    </div>
    <Toggle
      on={params.askRequired === true && params.askAllFields !== true}
      on:change={(e) => changeRequestedFields('required', e.detail)}
    />
  </div>
  <div class="grid">
    <div>
      <Label label={plugin.string.AskAllFields} />
    </div>
    <Toggle on={params.askAllFields === true} on:change={(e) => changeRequestedFields('all', e.detail)} />
  </div>
  <div class="divider" />
  <ResultsEditor {process} result={step.results} on:change={changeResults} />
{/if}

<style lang="scss">
  .divider {
    border-bottom: 1px solid var(--divider-color);
    margin: 1rem 0;
  }

  .grid {
    display: grid;
    grid-template-columns: 1fr 1.5fr;
    grid-auto-rows: minmax(2rem, max-content);
    justify-content: start;
    align-items: center;
    row-gap: 0.5rem;
    column-gap: 1rem;
    margin: 0.25rem 2rem 0;
    width: calc(100% - 4rem);
    height: min-content;
  }
</style>
