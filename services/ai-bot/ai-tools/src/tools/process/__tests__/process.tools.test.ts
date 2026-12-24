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

import core, {
  type AnyAttribute,
  type ArrOf,
  type Doc,
  type Enum,
  type ModulePermissionGroup,
  type Permission,
  type Ref
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import process, {
  type ApproveRequest,
  type ContextId,
  type Execution,
  type ProcessCustomEvent,
  type ProcessToDo,
  type State,
  type Step,
  type StepId,
  type Transition,
  type UserResult
} from '@hcengineering/process'
import { processCardActionsTool } from '../process.card_actions'
import { processCompleteTaskTool } from '../process.complete_task'
import { processDecideApprovalTool } from '../process.decide_approval'
import { processRollbackTool } from '../process.rollback'
import { processTriggerEventTool } from '../process.trigger_event'
import {
  AccountRole,
  createProcessFixture,
  enumType,
  ids,
  makeApproval,
  makeEventButton,
  makeExecution,
  makeToDo,
  makeTransition,
  referenceType,
  stringType,
  type ProcessFixture
} from './fixture'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: jest.fn(async (label: unknown) =>
    typeof label === 'string' && label.startsWith('embedded:embedded:')
      ? label.slice('embedded:embedded:'.length)
      : label
  )
}))

const decisionEnum = 'decision-enum' as Ref<Enum>
const guestPermission: Ref<Permission> = 'process:permission:GuestParticipate' as Ref<Permission>

function requestExpr (id: string, key: string, _class: string): string {
  return '${' + JSON.stringify({ type: 'userRequest', id, key, _class }).slice(1)
}

function action (id: string, params: Record<string, unknown>): Step<Doc> {
  const value: Step<Doc> = {
    _id: id as StepId,
    context: null,
    methodId: process.method.UpdateCard,
    params
  }
  return value
}

function addGuestPermission (fixture: ProcessFixture): void {
  const group: Partial<ModulePermissionGroup> = {
    _id: 'guest-permission-group' as Ref<ModulePermissionGroup>,
    _class: core.class.ModulePermissionGroup,
    space: core.space.Model,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    application: 'process:app:Process' as Ref<Doc>,
    role: AccountRole.Guest,
    permissions: [guestPermission],
    enabled: true
  }
  fixture.addDoc(group as ModulePermissionGroup)
}

function addDecisionResult (fixture: ProcessFixture): UserResult[] {
  fixture.addEnum(decisionEnum, ['show', 'hide'])
  fixture.addAttribute(ids.masterTag, {
    name: 'decision',
    label: getEmbeddedLabel('Decision'),
    type: enumType(decisionEnum)
  })
  return [
    {
      _id: 'result-decision' as ContextId,
      name: 'Decision',
      key: 'decision',
      type: enumType(decisionEnum),
      required: true
    }
  ]
}

type ProcessMutationResult = Awaited<ReturnType<typeof processCompleteTaskTool.execute>>

function expectProcessFailure (result: ProcessMutationResult, code: string): { details?: unknown, retryable?: boolean } {
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('Expected structured process failure result')
  expect(result.output.accepted).toBe(false)
  const { error } = result.output
  expect(error?.code).toBe(code)
  if (error === undefined) throw new Error('Expected process failure error')
  return error
}

describe('process card snapshot tool', () => {
  it('returns active execution summaries, executable actions and unavailable attachment actions', async () => {
    const fixture = createProcessFixture()
    const execution = makeExecution({
      rollback: [[], []],
      error: [
        {
          error: getEmbeddedLabel('Execution failed'),
          props: {},
          intlProps: {},
          transition: undefined
        }
      ],
      diagnostics: {
        state: ids.state1,
        checkedAt: 123,
        checks: [
          {
            transition: ids.transitionToDo,
            status: 'waiting',
            checkedAt: 100,
            reasons: [
              {
                code: 'tasks',
                message: getEmbeddedLabel('Waiting for tasks'),
                params: { total: 2, matched: 1 },
                mode: 'all',
                total: 2,
                matched: 1,
                dependencies: [{ _id: ids.todo, _class: process.class.ProcessToDo, matched: false }]
              }
            ]
          }
        ]
      }
    })
    const todo = makeToDo({ _id: ids.todo, execution: ids.execution })
    const approval = makeApproval({
      _id: ids.approval,
      execution: ids.execution,
      group: 'approval-group',
      actionType: 'review'
    })
    const event = makeEventButton({
      _id: ids.event,
      execution: ids.execution,
      card: ids.card,
      title: 'Confirm review',
      eventType: 'confirmed'
    })
    const eventSkip = makeEventButton({
      _id: ids.eventSkip,
      execution: ids.execution,
      card: ids.card,
      title: 'Skip attachments',
      eventType: 'skip',
      requireAttachments: false
    })
    const eventAttach = makeEventButton({
      _id: ids.eventAttach,
      execution: ids.execution,
      card: ids.card,
      title: 'Attach document',
      eventType: 'attach',
      requireAttachments: true
    })
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addDoc(approval)
    fixture.addDoc(event)
    fixture.addDoc(eventSkip)
    fixture.addDoc(eventAttach)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionEvent,
        trigger: process.trigger.OnEvent,
        triggerParams: { eventType: 'confirmed' },
        actions: []
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: 'transition-skip' as Ref<Transition>,
        trigger: process.trigger.OnEvent,
        triggerParams: { eventType: 'skip' },
        actions: []
      })
    )

    const result = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output.executions).toEqual([
      {
        id: ids.execution,
        isSubprocess: false,
        process: { id: ids.process, name: 'Review process' },
        state: { id: ids.state1, title: 'In review' },
        status: 'active',
        errors: ['Execution failed'],
        diagnostics: {
          stateId: ids.state1,
          checkedAt: 123,
          checks: [
            {
              transitionId: ids.transitionToDo,
              status: 'waiting',
              checkedAt: 100,
              reasons: [
                {
                  code: 'tasks',
                  message: 'Waiting for tasks',
                  mode: 'all',
                  total: 2,
                  matched: 1,
                  dependencies: [
                    {
                      id: ids.todo,
                      class: process.class.ProcessToDo,
                      matched: false,
                      kind: 'task',
                      title: 'Review task',
                      status: 'pending'
                    }
                  ]
                }
              ]
            }
          ]
        }
      }
    ])
    expect(result.output.actions.map((item) => item.kind)).toEqual(['task', 'approval', 'event', 'event', 'rollback'])
    expect(result.output.actions.find((item) => item.kind === 'approval')).toMatchObject({
      id: ids.approval,
      actionType: 'review',
      inputs: []
    })
    expect(result.output.actions.find((item) => item.id === ids.event)).toMatchObject({
      kind: 'event',
      executionId: ids.execution,
      title: 'Confirm review',
      inputs: []
    })
    expect(result.output.unavailableActions).toEqual([
      {
        id: ids.eventAttach,
        kind: 'event',
        executionId: ids.execution,
        title: 'Attach document',
        reason: 'attachments_required'
      }
    ])
    expect(result.output.actions.find((item) => item.kind === 'rollback')).toMatchObject({
      id: ids.execution,
      executionId: ids.execution,
      title: 'Rollback'
    })
    expect(result.output.executions[0].diagnostics?.checks[0].reasons[0].dependencies).toEqual([
      expect.objectContaining({ id: ids.todo, matched: false, kind: 'task', status: 'pending' })
    ])
    expect(result.output.relations).toEqual([
      expect.objectContaining({
        type: 'shared_execution',
        reason: 'same_execution',
        executionId: ids.execution
      })
    ])
  })

  it('shows only assigned tasks and approvals to guests and hides events and rollback', async () => {
    const fixture = createProcessFixture({ role: AccountRole.Guest })
    addGuestPermission(fixture)
    fixture.addDoc(
      makeExecution({
        rollback: [[]]
      })
    )
    fixture.addDoc(makeToDo({ _id: ids.todo, execution: ids.execution }))
    fixture.addDoc(makeEventButton({ _id: ids.event, execution: ids.execution }))

    const withPermission = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(withPermission.ok).toBe(true)
    if (withPermission.ok) {
      expect(withPermission.output.actions.map((item) => item.kind)).toEqual(['task'])
    }

    const fixtureWithoutPermission = createProcessFixture({ role: AccountRole.Guest })
    fixtureWithoutPermission.addDoc(
      makeExecution({
        rollback: [[]]
      })
    )
    fixtureWithoutPermission.addDoc(makeToDo({ _id: ids.todo, execution: ids.execution }))
    const withoutPermission = await processCardActionsTool.execute(
      { cardId: ids.card },
      fixtureWithoutPermission.context
    )
    expect(withoutPermission.ok).toBe(true)
    if (withoutPermission.ok) {
      expect(withoutPermission.output.actions).toEqual([])
    }
  })

  it('returns task result inputs with prefilled card values and card type errors', async () => {
    const fixture = createProcessFixture()
    const results = addDecisionResult(fixture)
    const todo = makeToDo({ _id: ids.todo, results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    const cardDoc = fixture.docs.find((doc) => doc._id === ids.card)
    if (cardDoc === undefined) throw new Error('Card fixture is missing')
    Object.assign(cardDoc, { decision: 'show' })

    const result = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output.actions[0]).toMatchObject({
        id: ids.todo,
        kind: 'task',
        inputs: [
          {
            key: 'decision',
            name: 'Decision',
            required: true,
            value: 'show',
            type: { kind: 'enum', values: ['show', 'hide'] }
          }
        ]
      })
    }

    const missingCard = await processCardActionsTool.execute({ cardId: 'missing-card' }, fixture.context)
    expect(missingCard.ok).toBe(false)
    if (!missingCard.ok) expect(missingCard.error.code).toBe('card_not_found')
  })
})

it('keeps the snapshot when one action input plan fails', async () => {
  const fixture = createProcessFixture()
  const execution = makeExecution({})
  fixture.addDoc(execution)
  fixture.addDoc(
    makeToDo({
      _id: ids.todo,
      results: [
        {
          _id: 'result-missing' as ContextId,
          name: 'Missing context',
          type: stringType(),
          required: true,
          selectionSpace: '${' + JSON.stringify({ type: 'context', id: 'missing-context' }).slice(1)
        }
      ]
    })
  )
  const result = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.output.executions).toHaveLength(1)
  expect(result.output.actions[0]).toMatchObject({
    id: ids.todo,
    kind: 'task',
    inputs: []
  })
  expect(result.output.actions[0].inputError).toEqual(expect.stringContaining('Could not determine inputs'))
})

describe('process task and approval mutations', () => {
  it('requires inputs before writing, then updates task completion and execution context', async () => {
    const fixture = createProcessFixture()
    const results = addDecisionResult(fixture)
    const todo = makeToDo({ _id: ids.todo, results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))

    const missing = await processCompleteTaskTool.execute({ cardId: ids.card, taskId: ids.todo }, fixture.context)
    const missingError = expectProcessFailure(missing, 'input_required')
    expect(missingError.details).toMatchObject({ missing: ['decision'] })
    expect(fixture.batchCount).toBe(0)

    const invalid = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { decision: 'wrong' } },
      fixture.context
    )
    const invalidError = expectProcessFailure(invalid, 'input_invalid')
    expect((invalidError.details as { invalid: unknown[] }).invalid).toEqual([
      expect.objectContaining({ key: 'decision', reason: 'invalid_select_option' })
    ])
    expect(fixture.batchCount).toBe(0)

    const completed = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { decision: 'show' }, waitMs: 0 },
      fixture.context
    )
    expect(completed.ok).toBe(true)
    if (!completed.ok) return
    expect(completed.output).toMatchObject({
      accepted: true,
      action: { id: ids.todo, kind: 'task', executionId: ids.execution }
    })
    const savedTodo = fixture.docs.find((doc) => doc._id === ids.todo) as ProcessToDo
    expect(typeof savedTodo.doneOn).toBe('number')
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context['result-decision' as ContextId]).toBe('show')
    expect(completed.output.snapshot?.actions.some((item) => item.id === ids.todo)).toBe(false)
  })

  it('writes changed context into todo.input for guest task completion', async () => {
    const fixture = createProcessFixture({ role: AccountRole.Guest })
    addGuestPermission(fixture)
    const results = addDecisionResult(fixture)
    const todo = makeToDo({ _id: ids.todo, results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))

    const result = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { decision: 'hide' }, waitMs: 0 },
      fixture.context
    )
    expect(result.ok).toBe(true)
    const savedTodo = fixture.docs.find((doc) => doc._id === ids.todo) as ProcessToDo
    expect(savedTodo.input).toEqual({ 'result-decision': 'hide' })
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context).toEqual({})
  })

  it('reports settled when the engine reaction is already visible and returns refreshed snapshot on stale action', async () => {
    const fixture = createProcessFixture()
    const results = addDecisionResult(fixture)
    const todo = makeToDo({ _id: ids.todo, results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
    fixture.onCommit = () => {
      const current = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
      current.diagnostics = { state: ids.state1, checkedAt: 42, checks: [] }
    }
    const settled = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { decision: 'show' }, waitMs: 0 },
      fixture.context
    )
    expect(settled.ok).toBe(true)
    if (settled.ok) expect(settled.output.settled).toBe(true)

    const stale = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { decision: 'show' }, waitMs: 0 },
      fixture.context
    )
    const staleError = expectProcessFailure(stale, 'action_not_available')
    expect(staleError.details).toMatchObject({
      snapshot: { cardId: ids.card }
    })
  })

  it('requires non-empty rejection reason and applies approval decisions with branch inputs', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'approveNote',
      label: getEmbeddedLabel('Approve note'),
      type: stringType()
    })
    const approval = makeApproval({ _id: ids.approval, execution: ids.execution, user: ids.employee })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(approval)
    fixture.addTransition(
      makeTransition({
        trigger: process.trigger.OnApproveRequestApproved,
        triggerParams: { _id: 'approval-group' },
        actions: [
          action('action-approved', {
            value: requestExpr('approve-note', 'approveNote', ids.masterTag)
          })
        ]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionRejected,
        trigger: process.trigger.OnApproveRequestRejected,
        triggerParams: { _id: 'approval-group' },
        actions: []
      })
    )

    const noReason = await processDecideApprovalTool.execute(
      { cardId: ids.card, approvalId: ids.approval, decision: 'reject' },
      fixture.context
    )
    expectProcessFailure(noReason, 'input_invalid')

    const reasonOnApprove = await processDecideApprovalTool.execute(
      { cardId: ids.card, approvalId: ids.approval, decision: 'approve', reason: 'no' },
      fixture.context
    )
    expectProcessFailure(reasonOnApprove, 'input_invalid')

    const missingInput = await processDecideApprovalTool.execute(
      { cardId: ids.card, approvalId: ids.approval, decision: 'approve' },
      fixture.context
    )
    expectProcessFailure(missingInput, 'input_required')
    expect(fixture.batchCount).toBe(0)

    const approved = await processDecideApprovalTool.execute(
      {
        cardId: ids.card,
        approvalId: ids.approval,
        decision: 'approve',
        inputs: { approveNote: 'looks good' },
        waitMs: 0
      },
      fixture.context
    )
    expect(approved.ok).toBe(true)
    if (!approved.ok) return
    expect(approved.output.action).toMatchObject({ id: ids.approval, kind: 'approval' })
    const savedApproval = fixture.docs.find((doc) => doc._id === ids.approval) as ApproveRequest
    expect(savedApproval.approved).toBe(true)
    expect(savedApproval.reason).toBeUndefined()
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context['approve-note' as ContextId]).toBe('looks good')
  })
})

it('rejects unknown input keys on an otherwise successful action without writing', async () => {
  const fixture = createProcessFixture()
  const todo = makeToDo({ _id: ids.todo })
  const execution = makeExecution({})
  fixture.addDoc(execution)
  fixture.addDoc(todo)
  fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
  const result = await processCompleteTaskTool.execute(
    { cardId: ids.card, taskId: ids.todo, inputs: { typoKey: 'x' }, waitMs: 0 },
    fixture.context
  )
  const resultError = expectProcessFailure(result, 'input_invalid')
  expect(resultError.details).toMatchObject({
    invalid: [expect.objectContaining({ key: 'typoKey', reason: 'not_requested' })]
  })
  expect(fixture.batchCount).toBe(0)
})

it('returns accepted with snapshotUnavailable when reading the refreshed snapshot fails after commit', async () => {
  const fixture = createProcessFixture()
  const todo = makeToDo({ _id: ids.todo })
  const execution = makeExecution({})
  fixture.addDoc(execution)
  fixture.addDoc(todo)
  fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
  fixture.onCommit = () => {
    fixture.client.findAll
      .mockRejectedValueOnce(new Error('Wait read failed'))
      .mockRejectedValueOnce(new Error('Snapshot read failed'))
  }
  const result = await processCompleteTaskTool.execute(
    { cardId: ids.card, taskId: ids.todo, waitMs: 0 },
    fixture.context
  )
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.output).toMatchObject({
    accepted: true,
    snapshotUnavailable: true
  })
  expect(result.output.snapshot).toBeUndefined()
  expect(result.output.warning).toEqual(expect.stringContaining('do not repeat this action'))
  const savedTodo = fixture.docs.find((doc) => doc._id === ids.todo) as ProcessToDo
  expect(typeof savedTodo.doneOn).toBe('number')
})

it('reports action_outcome_unknown when the commit result cannot be confirmed', async () => {
  const fixture = createProcessFixture()
  const todo = makeToDo({ _id: ids.todo })
  const execution = makeExecution({})
  fixture.addDoc(execution)
  fixture.addDoc(todo)
  fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
  fixture.commitThrows = true
  const result = await processCompleteTaskTool.execute(
    { cardId: ids.card, taskId: ids.todo, waitMs: 0 },
    fixture.context
  )
  const resultError = expectProcessFailure(result, 'action_outcome_unknown')
  expect(resultError.retryable).toBe(false)
})

describe('process snapshot planning metadata and waiting', () => {
  it('includes forward transition inputs with branches and action relations', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'taskNote',
      label: getEmbeddedLabel('Task note'),
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'approveNote',
      label: getEmbeddedLabel('Approve note'),
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'rejectNote',
      label: getEmbeddedLabel('Reject note'),
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'eventNote',
      label: getEmbeddedLabel('Event note'),
      type: stringType()
    })
    const execution = makeExecution({})
    const todo1 = makeToDo({
      _id: ids.todo,
      execution: ids.execution,
      group: 'task-group',
      completionMode: 'any'
    })
    const todo2 = makeToDo({
      _id: 'todo-2' as Ref<ProcessToDo>,
      execution: ids.execution,
      group: 'task-group',
      completionMode: 'any',
      title: 'Second task'
    })
    const approval1 = makeApproval({
      _id: ids.approval,
      execution: ids.execution,
      group: 'approval-group',
      completionMode: 'any'
    })
    const approval2 = makeApproval({
      _id: 'approval-2' as Ref<ApproveRequest>,
      execution: ids.execution,
      group: 'approval-group',
      completionMode: 'any'
    })
    const event1 = makeEventButton({ _id: ids.event, execution: ids.execution, eventType: 'confirmed' })
    const event2 = makeEventButton({ _id: ids.eventSkip, execution: ids.execution, eventType: 'confirmed' })
    fixture.addDoc(execution)
    fixture.addDoc(todo1)
    fixture.addDoc(todo2)
    fixture.addDoc(approval1)
    fixture.addDoc(approval2)
    fixture.addDoc(event1)
    fixture.addDoc(event2)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: 'task-group' },
        actions: [action('task-forward', { value: requestExpr('task-note', 'taskNote', ids.masterTag) })]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionApproved,
        trigger: process.trigger.OnApproveRequestApproved,
        triggerParams: { _id: 'approval-group' },
        actions: [action('approve-forward', { value: requestExpr('approve-note', 'approveNote', ids.masterTag) })]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionRejected,
        trigger: process.trigger.OnApproveRequestRejected,
        triggerParams: { _id: 'approval-group' },
        actions: [action('reject-forward', { value: requestExpr('reject-note', 'rejectNote', ids.masterTag) })]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionEvent,
        trigger: process.trigger.OnEvent,
        triggerParams: { eventType: 'confirmed' },
        actions: [action('event-forward', { value: requestExpr('event-note', 'eventNote', ids.masterTag) })]
      })
    )

    const result = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const task = result.output.actions.find((item) => item.id === ids.todo)
    expect(task).toMatchObject({ groupId: 'task-group', completionMode: 'any' })
    expect(task?.inputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'taskNote',
          required: true,
          branches: [
            expect.objectContaining({
              transitionId: ids.transitionToDo,
              toStateId: ids.state2,
              toStateTitle: 'Done'
            })
          ]
        })
      ])
    )
    const approval = result.output.actions.find((item) => item.id === ids.approval)
    expect(approval).toMatchObject({ groupId: 'approval-group', completionMode: 'any' })
    expect(approval?.inputs.map((item) => item.key)).toEqual(expect.arrayContaining(['approveNote', 'rejectNote']))
    expect(approval?.inputs.find((item) => item.key === 'approveNote')?.branches?.[0].decision).toBe('approve')
    expect(approval?.inputs.find((item) => item.key === 'rejectNote')?.branches?.[0].decision).toBe('reject')
    const event = result.output.actions.find((item) => item.id === ids.event)
    expect(event).toMatchObject({ eventType: 'confirmed' })
    expect(event?.inputs.find((item) => item.key === 'eventNote')?.branches?.[0].transitionId).toBe(ids.transitionEvent)
    expect(result.output.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'mutually_exclusive',
          reason: 'task_group_any',
          executionId: ids.execution,
          groupId: 'task-group',
          actionIds: expect.arrayContaining([ids.todo, 'todo-2'])
        }),
        expect.objectContaining({
          type: 'mutually_exclusive',
          reason: 'approval_group_any',
          executionId: ids.execution,
          groupId: 'approval-group',
          actionIds: expect.arrayContaining([ids.approval, 'approval-2'])
        }),
        expect.objectContaining({
          type: 'mutually_exclusive',
          reason: 'same_event_type',
          executionId: ids.execution,
          eventType: 'confirmed',
          actionIds: expect.arrayContaining([ids.event, ids.eventSkip])
        }),
        expect.objectContaining({
          type: 'shared_execution',
          reason: 'same_execution',
          executionId: ids.execution,
          actionIds: expect.arrayContaining([ids.todo, ids.approval, ids.event])
        })
      ])
    )
  })

  it('hides forward inputs that cannot trigger until all group tasks or approvals complete', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'taskNote',
      label: getEmbeddedLabel('Task note'),
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'approveNote',
      label: getEmbeddedLabel('Approve note'),
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'rejectNote',
      label: getEmbeddedLabel('Reject note'),
      type: stringType()
    })
    const execution = makeExecution({})
    const todo = makeToDo({
      _id: ids.todo,
      execution: ids.execution,
      group: 'task-group-all',
      completionMode: 'all'
    })
    const otherTodo = makeToDo({
      _id: 'other-todo' as Ref<ProcessToDo>,
      execution: ids.execution,
      group: 'task-group-all',
      completionMode: 'all'
    })
    const approval = makeApproval({
      _id: ids.approval,
      execution: ids.execution,
      group: 'approval-group-all',
      completionMode: 'all'
    })
    const otherApproval = makeApproval({
      _id: 'other-approval' as Ref<ApproveRequest>,
      execution: ids.execution,
      group: 'approval-group-all',
      completionMode: 'all'
    })
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addDoc(otherTodo)
    fixture.addDoc(approval)
    fixture.addDoc(otherApproval)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: 'task-group-all' },
        actions: [action('task-forward', { value: requestExpr('task-note', 'taskNote', ids.masterTag) })]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionApproved,
        trigger: process.trigger.OnApproveRequestApproved,
        triggerParams: { _id: 'approval-group-all' },
        actions: [action('approve-forward', { value: requestExpr('approve-note', 'approveNote', ids.masterTag) })]
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionRejected,
        trigger: process.trigger.OnApproveRequestRejected,
        triggerParams: { _id: 'approval-group-all' },
        actions: [action('reject-forward', { value: requestExpr('reject-note', 'rejectNote', ids.masterTag) })]
      })
    )
    const result = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const task = result.output.actions.find((item) => item.id === ids.todo)
    expect(task?.inputs).toEqual([])
    const approvalAction = result.output.actions.find((item) => item.id === ids.approval)
    expect(approvalAction?.inputs.map((item) => item.key)).toEqual(['rejectNote'])
    expect(approvalAction?.inputs[0].branches?.[0].decision).toBe('reject')

    otherTodo.doneOn = 1
    otherApproval.approved = true
    otherApproval.doneOn = 1
    const ready = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(ready.ok).toBe(true)
    if (!ready.ok) return
    expect(ready.output.actions.find((item) => item.id === ids.todo)?.inputs.map((item) => item.key)).toEqual([
      'taskNote'
    ])
    expect(ready.output.actions.find((item) => item.id === ids.approval)?.inputs.map((item) => item.key)).toEqual(
      expect.arrayContaining(['approveNote', 'rejectNote'])
    )
  })

  it('waits for child execution initialization before settling', async () => {
    const fixture = createProcessFixture()
    const todo = makeToDo({ _id: ids.todo })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
    fixture.onCommit = () => {
      const child = makeExecution({
        _id: ids.execution2,
        parentId: ids.execution,
        currentState: null as unknown as Ref<State>
      })
      fixture.addDoc(child)
      setTimeout(() => {
        const stored = fixture.docs.find((doc) => doc._id === ids.execution2) as Execution
        stored.currentState = ids.state1
        fixture.addDoc(
          makeToDo({
            _id: 'child-todo' as Ref<ProcessToDo>,
            execution: ids.execution2,
            title: 'Child task'
          })
        )
      }, 120)
    }
    const result = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, waitMs: 1000 },
      fixture.context
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output.settled).toBe(true)
    expect(result.output.snapshot?.executions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: ids.execution, isSubprocess: false }),
        expect.objectContaining({
          id: ids.execution2,
          parentId: ids.execution,
          isSubprocess: true,
          state: { id: ids.state1, title: 'In review' }
        })
      ])
    )
    expect(result.output.snapshot?.actions.some((item) => item.id === 'child-todo')).toBe(true)
  })

  it('ignores diagnostics timestamp updates when deciding settled', async () => {
    const fixture = createProcessFixture()
    const todo = makeToDo({ _id: ids.todo })
    const execution = makeExecution({
      diagnostics: { state: ids.state1, checkedAt: 1, checks: [] }
    })
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo } }))
    fixture.onCommit = () => {
      const current = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
      current.diagnostics = { state: ids.state1, checkedAt: 99, checks: [] }
    }
    const result = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, waitMs: 50 },
      fixture.context
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output.accepted).toBe(true)
    expect(result.output.settled).toBe(false)
    expect(result.output.warning).toContain('no stabilized process state')
  })

  it('marks event buttons without an OnEvent transition unavailable and rejects triggering', async () => {
    const fixture = createProcessFixture()
    const execution = makeExecution({})
    const event = makeEventButton({ _id: ids.event, execution: ids.execution, eventType: 'unmatched' })
    fixture.addDoc(execution)
    fixture.addDoc(event)
    const snapshot = await processCardActionsTool.execute({ cardId: ids.card }, fixture.context)
    expect(snapshot.ok).toBe(true)
    if (snapshot.ok) {
      expect(snapshot.output.actions).toEqual([])
      expect(snapshot.output.unavailableActions).toEqual([
        {
          id: ids.event,
          kind: 'event',
          executionId: ids.execution,
          title: 'Confirm',
          reason: 'no_matching_transition'
        }
      ])
    }
    const trigger = await processTriggerEventTool.execute(
      { cardId: ids.card, eventId: ids.event, waitMs: 0 },
      fixture.context
    )
    expectProcessFailure(trigger, 'action_not_available')
    expect(fixture.batchCount).toBe(0)
  })
})

describe('process prefill behavior', () => {
  it('accepts omitted markup, enum and reference-array prefills', async () => {
    const fixture = createProcessFixture()
    const interfaceEnum = 'interface-enum' as Ref<Enum>
    fixture.addEnum(interfaceEnum, ['Software', 'Hardware'])
    const markupType: AnyAttribute['type'] = {
      _class: core.class.TypeMarkup,
      label: getEmbeddedLabel('Markup')
    }
    const arrayType: ArrOf<AnyAttribute['type']> = {
      _class: core.class.ArrOf,
      label: getEmbeddedLabel('Array'),
      of: referenceType(ids.masterTag)
    }
    fixture.addAttribute(ids.masterTag, {
      name: 'description',
      label: getEmbeddedLabel('Description'),
      type: markupType
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'iface',
      label: getEmbeddedLabel('Interface'),
      type: enumType(interfaceEnum)
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'products',
      label: getEmbeddedLabel('Products'),
      type: arrayType
    })
    const product = {
      _id: 'product-1' as Ref<Doc>,
      _class: ids.masterTag,
      space: ids.space,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      title: 'Product'
    } as unknown as Doc
    fixture.addDoc(product)
    const todo = makeToDo({
      _id: ids.todo,
      results: [
        {
          _id: 'result-description' as ContextId,
          name: 'Description',
          key: 'description',
          type: markupType,
          required: true
        },
        {
          _id: 'result-interface' as ContextId,
          name: 'Interface',
          key: 'iface',
          type: enumType(interfaceEnum),
          required: true
        },
        {
          _id: 'result-products' as ContextId,
          name: 'Products',
          key: 'products',
          type: arrayType,
          required: true
        }
      ]
    })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo }, actions: [] }))
    const cardDoc = fixture.docs.find((doc) => doc._id === ids.card)
    if (cardDoc === undefined) throw new Error('Card fixture is missing')
    Object.assign(cardDoc, {
      description: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}',
      iface: 'Software',
      products: ['product-1']
    })
    const result = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, waitMs: 0 },
      fixture.context
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context['result-description' as ContextId]).toBe(
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}'
    )
    expect(savedExecution.context['result-interface' as ContextId]).toBe('Software')
    expect(savedExecution.context['result-products' as ContextId]).toEqual(['product-1'])
  })

  it('accepts omitted prefilled required values and lists only missing inputs in errors', async () => {
    const fixture = createProcessFixture()
    const decisionResults = addDecisionResult(fixture)
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewNote',
      label: getEmbeddedLabel('Review note'),
      type: stringType()
    })
    const todo = makeToDo({
      _id: ids.todo,
      results: [
        ...decisionResults,
        {
          _id: 'result-review-note' as ContextId,
          name: 'Review note',
          key: 'reviewNote',
          type: stringType(),
          required: true
        }
      ]
    })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(makeTransition({ triggerParams: { _id: ids.todo }, actions: [] }))
    const cardDoc = fixture.docs.find((doc) => doc._id === ids.card)
    if (cardDoc === undefined) throw new Error('Card fixture is missing')
    Object.assign(cardDoc, { decision: 'show' })

    const incomplete = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, waitMs: 0 },
      fixture.context
    )
    const incompleteError = expectProcessFailure(incomplete, 'input_required')
    const details = incompleteError.details as {
      inputs: Array<{ key: string, prefilled?: boolean }>
      missing: string[]
    }
    expect(details.missing).toEqual(['reviewNote'])
    expect(details.inputs.map((item) => item.key)).toEqual(['reviewNote'])

    const completed = await processCompleteTaskTool.execute(
      { cardId: ids.card, taskId: ids.todo, inputs: { reviewNote: 'checked' }, waitMs: 0 },
      fixture.context
    )
    expect(completed.ok).toBe(true)
    if (!completed.ok) return
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context['result-decision' as ContextId]).toBe('show')
    expect(savedExecution.context['result-review-note' as ContextId]).toBe('checked')
  })
})

describe('process event and rollback mutations', () => {
  it('triggers event buttons with transition inputs and rejects attachment-only buttons', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'eventNote',
      label: getEmbeddedLabel('Event note'),
      type: stringType()
    })
    const event = makeEventButton({
      _id: ids.event,
      execution: ids.execution,
      eventType: 'confirmed',
      requireAttachments: false
    })
    const attachEvent = makeEventButton({
      _id: ids.eventAttach,
      execution: ids.execution,
      eventType: 'attached',
      requireAttachments: true
    })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(event)
    fixture.addDoc(attachEvent)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionEvent,
        trigger: process.trigger.OnEvent,
        triggerParams: { eventType: 'confirmed' },
        actions: [
          action('action-event', {
            value: requestExpr('event-note', 'eventNote', ids.masterTag)
          })
        ]
      })
    )

    const unavailable = await processTriggerEventTool.execute(
      { cardId: ids.card, eventId: ids.eventAttach },
      fixture.context
    )
    expectProcessFailure(unavailable, 'attachments_required')

    const missing = await processTriggerEventTool.execute({ cardId: ids.card, eventId: ids.event }, fixture.context)
    expectProcessFailure(missing, 'input_required')
    expect(fixture.batchCount).toBe(0)

    const triggered = await processTriggerEventTool.execute(
      { cardId: ids.card, eventId: ids.event, inputs: { eventNote: 'ok' }, waitMs: 0 },
      fixture.context
    )
    expect(triggered.ok).toBe(true)
    if (!triggered.ok) return
    expect(triggered.output.action).toMatchObject({ id: ids.event, kind: 'event' })
    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    expect(savedExecution.context['event-note' as ContextId]).toBe('ok')
    const customEvent = fixture.docs.find(
      (doc) => doc._class === process.class.ProcessCustomEvent
    ) as ProcessCustomEvent
    expect(customEvent).toMatchObject({
      execution: ids.execution,
      eventType: 'confirmed',
      card: ids.card
    })
  })

  it('rolls back only active executions with rollback history and denies guests', async () => {
    const fixture = createProcessFixture()
    const execution = makeExecution({ rollback: [[]] })
    fixture.addDoc(execution)

    const result = await processRollbackTool.execute(
      { cardId: ids.card, executionId: ids.execution, waitMs: 0 },
      fixture.context
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output.action).toMatchObject({
        id: ids.execution,
        kind: 'rollback',
        executionId: ids.execution
      })
    }
    const customEvent = fixture.docs.find(
      (doc) => doc._class === process.class.ProcessCustomEvent
    ) as ProcessCustomEvent
    expect(customEvent).toMatchObject({
      execution: ids.execution,
      eventType: 'rollback',
      card: ids.card
    })

    const savedExecution = fixture.docs.find((doc) => doc._id === ids.execution) as Execution
    savedExecution.rollback = []
    const noHistory = await processRollbackTool.execute(
      { cardId: ids.card, executionId: ids.execution, waitMs: 0 },
      fixture.context
    )
    expectProcessFailure(noHistory, 'action_not_available')

    const guestFixture = createProcessFixture({ role: AccountRole.Guest })
    guestFixture.addDoc(makeExecution({ rollback: [[]] }))
    const guest = await processRollbackTool.execute(
      { cardId: ids.card, executionId: ids.execution, waitMs: 0 },
      guestFixture.context
    )
    expectProcessFailure(guest, 'permission_denied')
  })

  it('returns action_not_available with a fresh snapshot when conditional batch fails', async () => {
    const fixture = createProcessFixture()
    const execution = makeExecution({ rollback: [[]] })
    fixture.addDoc(execution)
    fixture.commitResult = false
    const result = await processRollbackTool.execute(
      { cardId: ids.card, executionId: ids.execution, waitMs: 0 },
      fixture.context
    )
    const resultError = expectProcessFailure(result, 'action_not_available')
    expect(resultError.details).toMatchObject({ snapshot: { cardId: ids.card } })
  })
})
