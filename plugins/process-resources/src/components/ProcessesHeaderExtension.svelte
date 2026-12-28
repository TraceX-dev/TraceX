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
  import { Card, MasterTag, Tag } from '@hcengineering/card'
  import { getCurrentEmployee } from '@hcengineering/contact'
  import { AccountRole, Class, Doc, getCurrentAccount, hasAccountRole, Ref } from '@hcengineering/core'
  import { getEmbeddedLabel, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import {
    ApproveRequest,
    EventButton,
    Execution,
    ExecutionStatus,
    Process,
    ProcessToDo,
    State
  } from '@hcengineering/process'
  import { Button, showPopup } from '@hcengineering/ui'
  import RequestAttachments from './RequestAttachments.svelte'
  import process from '../plugin'
  import { createExecution } from '../utils'
  import ApproveRequestButtons from './ApproveRequestButtons.svelte'
  import { canParticipateInProcessesStore } from '../guestParticipation'

  export let card: Card
  export let onActionsChange: ((hasActions: boolean) => void) | undefined = undefined

  let docs: Execution[] = []
  let todos: ProcessToDo[] = []
  let actions: EventButton[] = []
  let headerProcesses: Process[] = []
  let pendingButtons = new Set<Ref<Doc>>()

  const buttonsQuery = createQuery()
  $: buttonsQuery.query(
    process.class.EventButton,
    {
      card: card._id
    },
    (res) => {
      actions = res
    }
  )

  const executionQuery = createQuery()
  $: executionQuery.query(
    process.class.Execution,
    {
      card: card._id,
      status: ExecutionStatus.Active
    },
    (res) => {
      docs = res
    }
  )

  type PossibleProcessClass = Ref<MasterTag | Tag>

  function getCardPossibleClasses (value: Card): PossibleProcessClass[] {
    const hierarchy = client.getHierarchy()
    const classes = new Set<Ref<Class<Doc>>>(hierarchy.getAncestors(value._class))
    const mixins = hierarchy.getAllPossibleMixins(value._class).filter((mixin) => hierarchy.hasMixin(value, mixin))
    for (const mixin of mixins) {
      classes.add(mixin)
    }
    return [...classes] as PossibleProcessClass[]
  }

  $: possibleProcessClasses = getCardPossibleClasses(card)

  const headerProcessesQuery = createQuery()
  $: headerProcessesQuery.query(
    process.class.Process,
    {
      masterTag: { $in: possibleProcessClasses },
      showInHeader: true,
      automationOnly: { $ne: true }
    },
    (res) => {
      headerProcesses = res
    }
  )

  const emp = getCurrentEmployee()
  const account = getCurrentAccount()
  // Guests only complete the tasks assigned to them: events, starting and rolling back processes are not
  // available to them yet and would be rejected by the server.
  const isGuest = !hasAccountRole(account, AccountRole.User)

  const query = createQuery()
  $: query.query(
    process.class.ProcessToDo,
    {
      execution: { $in: docs.map((d) => d._id) },
      user: emp,
      doneOn: null
    },
    (res) => {
      todos = res
    }
  )

  const client = getClient()

  async function submitButton (id: Ref<Doc>, submit: () => Promise<unknown>): Promise<void> {
    if (pendingButtons.has(id)) return
    pendingButtons = new Set(pendingButtons).add(id)
    try {
      await submit()
    } catch (error: unknown) {
      await setPlatformStatus(unknownError(error))
    } finally {
      pendingButtons.delete(id)
      pendingButtons = new Set(pendingButtons)
    }
  }

  async function checkTodo (todo: ProcessToDo): Promise<void> {
    await submitButton(todo._id, () =>
      client.update(todo, {
        doneOn: new Date().getTime()
      })
    )
  }

  async function performAction (action: EventButton): Promise<void> {
    if (action.requireAttachments !== undefined) {
      showPopup(RequestAttachments, { action, card })
      return
    }
    await submitButton(action._id, () =>
      client.createDoc(process.class.ProcessCustomEvent, action.space, {
        execution: action.execution,
        eventType: action.eventType,
        card: card._id
      })
    )
  }

  async function performRollback (execution: Execution): Promise<void> {
    await client.createDoc(process.class.ProcessCustomEvent, execution.space, {
      execution: execution._id,
      eventType: 'rollback',
      card: card._id
    })
  }

  async function runProcess (value: Process): Promise<void> {
    const tx = await createExecution(card._id, value._id, card.space, client.txFactory)
    if (tx !== undefined) {
      await client.tx(tx)
    }
  }

  interface ExecutionActionGroup {
    execution: Execution
    process: Process | undefined
    state: State | undefined
    rollback: boolean
    todos: ProcessToDo[]
    actions: EventButton[]
  }

  $: activeProcesses = new Set(docs.map((d) => d.process))
  $: activeExecutionIds = new Set(docs.map((d) => d._id))
  $: visibleHeaderProcesses = headerProcesses.filter(
    (value) => !value.parallelExecutionForbidden || !activeProcesses.has(value._id)
  )
  $: activeActions = actions.filter(
    (action) => activeExecutionIds.has(action.execution) && (action.user === undefined || action.user === emp)
  )
  $: executionGroups = docs
    .map((execution): ExecutionActionGroup => {
      const model = client.getModel()
      return {
        execution,
        process: model.findObject(execution.process),
        state: model.findObject(execution.currentState),
        rollback: !isGuest && execution.rollback.length > 0,
        todos: $canParticipateInProcessesStore ? todos.filter((todo) => todo.execution === execution._id) : [],
        actions: isGuest ? [] : activeActions.filter((action) => action.execution === execution._id)
      }
    })
    .filter((group) => group.rollback || group.todos.length > 0 || group.actions.length > 0)
  $: hasActions = executionGroups.length > 0 || (!isGuest && visibleHeaderProcesses.length > 0)

  let previousHasActions: boolean | undefined = undefined
  $: if (previousHasActions !== hasActions) {
    previousHasActions = hasActions
    onActionsChange?.(hasActions)
  }

  function isRequest (todo: ProcessToDo): todo is ApproveRequest {
    return todo._class === process.class.ApproveRequest
  }
</script>

{#if hasActions}
  <div class="no-print flex-col flex-gap-1 w-full pt-2 pb-2 pl-4 pr-8 bottom-divider">
    {#each executionGroups as group (group.execution._id)}
      <div class="process-row flex flex-wrap items-center justify-between w-full min-w-0">
        <div class="process-context flex flex-wrap items-center min-w-0 text-md">
          <span class="required-dot flex-no-shrink background-primary-color" />
          {#if group.process?.name}
            <span class="process-name caption-color font-medium">{group.process.name}</span>
          {/if}
          {#if group.state?.title}
            <span class="process-separator content-color">·</span>
            <span class="process-state content-color">{group.state.title}</span>
          {/if}
        </div>
        <div class="flex flex-wrap items-center justify-end flex-gap-2 ml-auto min-w-0">
          {#if group.rollback}
            <Button
              kind={'dangerous'}
              label={process.string.Rollback}
              on:click={() => performRollback(group.execution)}
            />
          {/if}
          {#each group.todos as todo (todo._id)}
            {#if isRequest(todo)}
              <ApproveRequestButtons {todo} />
            {:else}
              <Button
                kind={'primary'}
                label={getEmbeddedLabel(todo.title)}
                loading={pendingButtons.has(todo._id)}
                on:click={() => checkTodo(todo)}
              />
            {/if}
          {/each}
          {#each group.actions as action (action._id)}
            <Button
              kind={'primary'}
              label={getEmbeddedLabel(action.title)}
              loading={pendingButtons.has(action._id)}
              on:click={() => performAction(action)}
            />
          {/each}
        </div>
      </div>
    {/each}
    {#if !isGuest}
      {#each visibleHeaderProcesses as headerProcess (headerProcess._id)}
        <div class="process-row flex flex-wrap items-center justify-between w-full min-w-0">
          <div class="process-context flex flex-wrap items-center min-w-0 text-md">
            <span class="process-name content-color font-normal">{headerProcess.name}</span>
          </div>
          <div class="flex flex-wrap items-center justify-end flex-gap-2 ml-auto min-w-0">
            <Button kind={'primary'} label={process.string.RunProcess} on:click={() => runProcess(headerProcess)} />
          </div>
        </div>
      {/each}
    {/if}
  </div>
{/if}

<style lang="scss">
  .process-row {
    gap: 0.25rem 0.75rem;
  }

  .process-context {
    flex: 1 1 10rem;
    gap: 0.25rem 0.375rem;
  }

  .required-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .process-name,
  .process-separator,
  .process-state {
    overflow-wrap: anywhere;
  }
</style>
