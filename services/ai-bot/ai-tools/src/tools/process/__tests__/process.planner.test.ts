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

import card from '@hcengineering/card'
import contact from '@hcengineering/contact'
import core, { type Class, type Doc, type Enum, type Ref } from '@hcengineering/core'
import process, {
  type ApproveRequest,
  type ContextId,
  type Execution,
  type Process,
  type ProcessToDo,
  type State,
  type Step,
  type StepId,
  type Transition,
  type UserResult
} from '@hcengineering/process'
import { planApprovalDecision, planEventAction, planTaskCompletion } from '../input-planner'
import { createPlannerContext, resolveProcessActor } from '../actor'
import {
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

function requestExpr (id: string, key: string, _class: string): string {
  return '${' + JSON.stringify({ type: 'userRequest', id, key, _class }).slice(1)
}

function makeAction (id: string, params: Record<string, unknown>): Step<Doc> {
  const value: Step<Doc> = {
    _id: id as StepId,
    context: null,
    methodId: process.method.UpdateCard,
    params
  }
  return value
}

function addTaskResultFields (fixture: ProcessFixture): UserResult[] {
  fixture.addAttribute(ids.masterTag, {
    name: 'decision',
    label: 'Decision' as never,
    type: enumType(decisionEnum)
  })
  fixture.addAttribute(ids.masterTag, {
    name: 'note2',
    label: 'Note 2' as never,
    type: stringType(),
    visibleIf: { decision: 'show' }
  })
  fixture.addAttribute(ids.masterTag, {
    name: 'reviewer',
    label: 'Reviewer' as never,
    type: referenceType(contact.mixin.Employee)
  })
  return [
    {
      _id: 'result-decision' as ContextId,
      name: 'Decision',
      key: 'decision',
      type: enumType(decisionEnum),
      required: true
    },
    {
      _id: 'result-note2' as ContextId,
      name: 'Note 2',
      key: 'note2',
      type: stringType(),
      required: true
    }
  ]
}

async function plannerFor (fixture: ProcessFixture): Promise<ReturnType<typeof createPlannerContext>> {
  const actor = await resolveProcessActor(fixture.context)
  if (actor === undefined) throw new Error('Expected fixture actor')
  return createPlannerContext(fixture.context, actor)
}

describe('process input planner', () => {
  it('requires task results, then additional transition inputs, and drops hidden results', async () => {
    const fixture = createProcessFixture()
    fixture.addEnum(decisionEnum, ['show', 'hide'])
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewNote',
      label: 'Review note' as never,
      type: stringType()
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewDate',
      label: 'Review date' as never,
      type: { _class: core.class.TypeDate, label: 'Date' as never }
    })
    const results = addTaskResultFields(fixture)
    const todo = makeToDo({ results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: [
          makeAction('action-note', {
            value: requestExpr('review-note', 'reviewNote', ids.masterTag)
          }),
          makeAction('action-date', {
            value: requestExpr('review-date', 'reviewDate', ids.masterTag)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)

    const initial = await planTaskCompletion(planner, execution, todo, {})
    expect(initial.ok).toBe(false)
    if (!initial.ok) {
      expect(initial.missing).toEqual(['decision'])
      expect(initial.inputs.map((input) => input.key)).toEqual(['decision'])
      expect(initial.inputs[0]).toMatchObject({ required: true, type: { kind: 'enum', values: ['show', 'hide'] } })
    }

    const withDecision = await planTaskCompletion(planner, execution, todo, { decision: 'hide' })
    expect(withDecision.ok).toBe(false)
    if (!withDecision.ok) {
      expect(withDecision.missing).toEqual(['reviewNote'])
      expect(withDecision.inputs.map((input) => input.key)).toEqual(['decision', 'reviewNote'])
    }

    const invalidEnum = await planTaskCompletion(planner, execution, todo, { decision: 'invalid' })
    expect(invalidEnum.ok).toBe(false)
    if (!invalidEnum.ok) {
      expect(invalidEnum.invalid[0]).toMatchObject({
        key: 'decision',
        reason: 'invalid_select_option',
        allowedValues: ['show', 'hide']
      })
    }

    const unknown = await planTaskCompletion(planner, execution, todo, {
      decision: 'hide',
      reviewNote: 'looks good',
      reviewDate: 1700000000000,
      unknownKey: 'x'
    })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.invalid).toEqual(
        expect.arrayContaining([expect.objectContaining({ key: 'unknownKey', reason: 'not_requested' })])
      )
    }

    const wrongDate = await planTaskCompletion(planner, execution, todo, {
      decision: 'hide',
      reviewNote: 'looks good',
      reviewDate: 'today'
    })
    expect(wrongDate.ok).toBe(false)
    if (!wrongDate.ok) {
      expect(wrongDate.invalid).toEqual(
        expect.arrayContaining([expect.objectContaining({ key: 'reviewDate', reason: 'expected_number' })])
      )
    }

    const complete = await planTaskCompletion(planner, execution, todo, {
      decision: 'show',
      note2: 'Second note',
      reviewNote: 'looks good',
      reviewDate: 1700000000000
    })
    expect(complete).toMatchObject({ ok: true, changed: true })
    if (complete.ok) {
      expect(complete.context['result-decision' as ContextId]).toBe('show')
      expect(complete.context['result-note2' as ContextId]).toBe('Second note')
      expect(complete.context['review-note' as ContextId]).toBe('looks good')
      expect(complete.context['review-date' as ContextId]).toBe(1700000000000)
      expect(complete.contextToSave).toEqual(complete.context)
    }
  })

  it('ignores hidden result values and removes hidden result context keys', async () => {
    const fixture = createProcessFixture()
    fixture.addEnum(decisionEnum, ['show', 'hide'])
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewNote',
      label: 'Review note' as never,
      type: stringType()
    })
    const results = addTaskResultFields(fixture)
    const todo = makeToDo({ results })
    const oldContext = {
      'result-note2': 'old hidden value',
      existing: 'kept'
    } as unknown as Execution['context']
    const execution = makeExecution({ context: oldContext })
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: [
          makeAction('action-note', {
            value: requestExpr('review-note', 'reviewNote', ids.masterTag)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)
    const plan = await planTaskCompletion(planner, execution, todo, {
      decision: 'hide',
      note2: 'ignored hidden value',
      reviewNote: 'done'
    })
    expect(plan.ok).toBe(true)
    if (plan.ok) {
      expect(plan.context['result-note2' as ContextId]).toBeUndefined()
      expect(plan.context['result-decision' as ContextId]).toBe('hide')
      expect((plan.context as unknown as Record<string, unknown>).existing).toBe('kept')
    }
  })

  it('validates referenced objects and selection restrictions', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewer',
      label: 'Reviewer' as never,
      type: referenceType(contact.mixin.Employee)
    })
    const results: UserResult[] = [
      {
        _id: 'result-reviewer' as ContextId,
        name: 'Reviewer',
        key: 'reviewer',
        type: referenceType(contact.mixin.Employee),
        required: true
      }
    ]
    const todo = makeToDo({ results })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: []
      })
    )
    const planner = await plannerFor(fixture)

    const missing = await planTaskCompletion(planner, execution, todo, {})
    expect(missing.ok).toBe(false)

    const unknownRef = await planTaskCompletion(planner, execution, todo, {
      reviewer: 'missing-employee'
    })
    expect(unknownRef.ok).toBe(false)
    if (!unknownRef.ok) {
      expect(unknownRef.invalid[0]).toMatchObject({ key: 'reviewer', reason: 'reference_not_found' })
    }

    const valid = await planTaskCompletion(planner, execution, todo, { reviewer: ids.employee })
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      expect(valid.context['result-reviewer' as ContextId]).toBe(ids.employee)
    }
  })

  it('plans approval transitions with branch-specific inputs', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'rejectionNote',
      label: 'Rejection note' as never,
      type: stringType()
    })
    const approval = makeApproval({ group: 'approval-group', user: ids.employee })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(approval)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionApproved,
        trigger: process.trigger.OnApproveRequestApproved,
        triggerParams: { _id: 'approval-group' },
        actions: [
          makeAction('action-approved', {
            value: requestExpr('approve-note', 'rejectionNote', ids.masterTag)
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
    const planner = await plannerFor(fixture)

    const approved = await planApprovalDecision(planner, execution, approval, true, {})
    expect(approved.ok).toBe(false)
    if (!approved.ok) {
      expect(approved.missing).toEqual(['rejectionNote'])
    }

    const complete = await planApprovalDecision(planner, execution, approval, true, {
      rejectionNote: 'approved anyway'
    })
    expect(complete).toMatchObject({ ok: true, changed: true })
    if (complete.ok) {
      expect(complete.context['approve-note' as ContextId]).toBe('approved anyway')
    }

    const rejected = await planApprovalDecision(planner, execution, approval, false, {})
    expect(rejected).toMatchObject({ ok: true, changed: false })
  })

  it('plans event transition inputs and supports nested subprocess start inputs', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'eventNote',
      label: 'Event note' as never,
      type: stringType()
    })
    const button = makeEventButton({ _id: ids.event, eventType: 'review-confirmed' })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(button)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionEvent,
        trigger: process.trigger.OnEvent,
        triggerParams: { eventType: 'review-confirmed' },
        actions: [
          makeAction('action-event', {
            value: requestExpr('event-note', 'eventNote', ids.masterTag)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)

    const missing = await planEventAction(planner, execution, button, {})
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.missing).toEqual(['eventNote'])
    }

    const complete = await planEventAction(planner, execution, button, { eventNote: 'confirmed' })
    expect(complete).toMatchObject({ ok: true, changed: true })
    if (complete.ok) {
      expect(complete.context['event-note' as ContextId]).toBe('confirmed')
    }
  })

  it('collects initial subprocess input requirements from a parent task transition', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'childNote',
      label: 'Child note' as never,
      type: stringType()
    })
    const childProcess: Partial<Process> = {
      _id: ids.childProcess,
      _class: process.class.Process,
      space: core.space.Model,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      name: 'Child process',
      description: '',
      masterTag: ids.masterTag,
      rank: '0',
      context: {}
    }
    fixture.modelDocs.set(ids.childProcess, childProcess as Process)
    const childState: Partial<State> = {
      _id: ids.childState,
      _class: process.class.State,
      space: core.space.Model,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      process: ids.childProcess,
      title: 'Child state',
      rank: '0'
    }
    fixture.modelDocs.set(ids.childState, childState as State)
    const childTransition = makeTransition({
      _id: ids.childTransition,
      process: ids.childProcess,
      from: null,
      to: ids.childState,
      trigger: process.trigger.OnExecutionStart,
      triggerParams: {},
      actions: [
        makeAction('action-child', {
          value: requestExpr('child-note', 'childNote', ids.masterTag)
        })
      ]
    })
    fixture.modelDocs.set(childTransition._id, childTransition)
    const todo = makeToDo({})
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    const runChildAction: Step<Doc> = {
      _id: 'action-run-child' as StepId,
      context: { _id: 'child-context' as ContextId },
      methodId: process.method.RunSubProcess,
      params: { _id: ids.childProcess, context: {} }
    }
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: [runChildAction]
      })
    )
    const planner = await plannerFor(fixture)
    const missing = await planTaskCompletion(planner, execution, todo, {})
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.missing).toContain('childNote')
    }

    const complete = await planTaskCompletion(planner, execution, todo, { childNote: 'child value' })
    expect(complete).toMatchObject({ ok: true, changed: true })
    if (complete.ok) {
      expect(complete.context['child-note' as ContextId]).toBe('child value')
      expect(complete.context['child-context' as ContextId]).toMatchObject({
        context: expect.objectContaining({ 'child-note': 'child value' }),
        changed: true
      })
    }
  })

  it('collects inputs from automatic transitions after the chosen transition', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'autoNote',
      label: 'Auto note' as never,
      type: stringType()
    })
    const state3Id = 'state-3' as Ref<State>
    const state3: Partial<State> = {
      _id: state3Id,
      _class: process.class.State,
      space: core.space.Model,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      process: ids.process,
      title: 'Auto done',
      rank: '2'
    }
    fixture.modelDocs.set(state3Id, state3 as State)
    const todo = makeToDo({})
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: []
      })
    )
    fixture.addTransition(
      makeTransition({
        _id: 'transition-auto' as Ref<Transition>,
        from: ids.state2,
        to: state3Id,
        trigger: process.trigger.OnTime,
        triggerParams: { value: 1 },
        actions: [
          makeAction('action-auto', {
            value: requestExpr('auto-note', 'autoNote', ids.masterTag)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)
    const missing = await planTaskCompletion(planner, execution, todo, {})
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.missing).toEqual(['autoNote'])
      expect(missing.inputs.map((input) => input.key)).toEqual(['autoNote'])
    }
    const complete = await planTaskCompletion(planner, execution, todo, { autoNote: 'automatic' })
    expect(complete).toMatchObject({ ok: true, changed: true })
    if (complete.ok) {
      expect(complete.context['auto-note' as ContextId]).toBe('automatic')
    }
  })

  it('validates selection space restrictions for reference results', async () => {
    const fixture = createProcessFixture()
    const todo = makeToDo({})
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: []
      })
    )
    const planner = await plannerFor(fixture)
    const restrictedTodo: ProcessToDo = {
      ...todo,
      results: [
        {
          _id: 'result-reviewer' as ContextId,
          name: 'Reviewer',
          key: 'reviewer',
          type: referenceType(contact.mixin.Employee),
          required: true,
          selectionSpace: 'other-space'
        }
      ]
    }
    const rejected = await planTaskCompletion(planner, execution, restrictedTodo, { reviewer: ids.employee })
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.invalid[0]).toMatchObject({ key: 'reviewer', reason: 'selection_not_allowed' })
    }
    const allowed: ProcessToDo = {
      ...restrictedTodo,
      results: restrictedTodo.results?.map((result) => ({ ...result, selectionSpace: ids.space }))
    }
    const accepted = await planTaskCompletion(planner, execution, allowed, { reviewer: ids.employee })
    expect(accepted.ok).toBe(true)
  })

  it('validates _class user-request inputs as concrete subtypes of the parent master tag', async () => {
    const fixture = createProcessFixture()
    const rootId = 'root-type' as Ref<Class<Doc>>
    const concreteId = 'concrete-type' as Ref<Class<Doc>>
    const leafId = 'leaf-type' as Ref<Class<Doc>>
    const removedId = 'removed-type' as Ref<Class<Doc>>
    fixture.addClass(rootId, 'Root type', {
      masterTag: true,
      baseType: true,
      extendsId: card.class.Card
    })
    fixture.addClass(concreteId, 'Concrete type', {
      masterTag: true,
      baseType: true,
      extendsId: rootId
    })
    fixture.addClass(leafId, 'Leaf type', {
      masterTag: true,
      extendsId: concreteId
    })
    fixture.addClass(removedId, 'Removed type', {
      masterTag: true,
      removed: true,
      extendsId: rootId
    })
    const todo = makeToDo({})
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: [
          makeAction('action-class', {
            value: requestExpr('class-input', '_class', rootId)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)
    for (const value of [rootId, concreteId, removedId, contact.mixin.Employee, ids.masterTag]) {
      const invalid = await planTaskCompletion(planner, execution, todo, { _class: value })
      expect(invalid.ok).toBe(false)
      if (!invalid.ok) {
        expect(invalid.invalid).toEqual(
          expect.arrayContaining([expect.objectContaining({ key: '_class', reason: 'invalid_class' })])
        )
      }
    }
    const valid = await planTaskCompletion(planner, execution, todo, { _class: leafId })
    expect(valid).toMatchObject({ ok: true, changed: true })
    if (valid.ok) {
      expect(valid.context['class-input' as ContextId]).toBe(leafId)
    }
  })

  it('treats invalid prefills and optional null results like the result input dialog', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'reviewer',
      label: 'Reviewer' as never,
      type: referenceType(contact.mixin.Employee),
      required: true
    })
    fixture.addAttribute(ids.masterTag, {
      name: 'optionalNote',
      label: 'Optional note' as never,
      type: stringType(),
      required: true
    })
    const todo = makeToDo({
      results: [
        {
          _id: 'result-reviewer' as ContextId,
          name: 'Reviewer',
          key: 'reviewer',
          type: referenceType(contact.mixin.Employee),
          required: true
        },
        {
          _id: 'result-optional' as ContextId,
          name: 'Optional note',
          key: 'optionalNote',
          type: stringType(),
          required: false
        }
      ]
    })
    const execution = makeExecution({
      context: { existing: 'kept' } as unknown as Execution['context']
    })
    fixture.addDoc(execution)
    fixture.addDoc(todo)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionToDo,
        triggerParams: { _id: ids.todo },
        actions: []
      })
    )
    const cardDoc = fixture.docs.find((doc) => doc._id === ids.card)
    if (cardDoc === undefined) throw new Error('Card fixture is missing')
    Object.assign(cardDoc, { reviewer: 'missing-employee', optionalNote: 'old' })
    const planner = await plannerFor(fixture)
    const missing = await planTaskCompletion(planner, execution, todo, {})
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.missing).toEqual(['reviewer'])
      expect(missing.invalid).toEqual([])
    }
    const cleared = await planTaskCompletion(planner, execution, todo, {
      reviewer: ids.employee,
      optionalNote: null
    })
    expect(cleared).toMatchObject({ ok: true, changed: true })
    if (cleared.ok) {
      expect((cleared.context as unknown as Record<string, unknown>).existing).toBe('kept')
      expect(cleared.context['result-optional' as ContextId]).toBeUndefined()
    }
  })

  it('requires all approval group members in all mode before treating the approval transition as matched', async () => {
    const fixture = createProcessFixture()
    fixture.addAttribute(ids.masterTag, {
      name: 'approveNote',
      label: 'Approve note' as never,
      type: stringType()
    })
    const first = makeApproval({
      _id: 'approval-first' as Ref<ApproveRequest>,
      execution: ids.execution,
      group: 'approval-group',
      user: ids.employee,
      completionMode: 'all'
    })
    const second = makeApproval({
      _id: ids.approval,
      execution: ids.execution,
      group: 'approval-group',
      user: 'other-employee' as typeof ids.employee,
      completionMode: 'all'
    })
    const execution = makeExecution({})
    fixture.addDoc(execution)
    fixture.addDoc(first)
    fixture.addDoc(second)
    fixture.addTransition(
      makeTransition({
        _id: ids.transitionApproved,
        trigger: process.trigger.OnApproveRequestApproved,
        triggerParams: { _id: 'approval-group' },
        actions: [
          makeAction('action-approved', {
            value: requestExpr('approve-note', 'approveNote', ids.masterTag)
          })
        ]
      })
    )
    const planner = await plannerFor(fixture)
    const firstDecision = await planApprovalDecision(planner, execution, first, true, {})
    expect(firstDecision).toMatchObject({ ok: true, changed: false })
    const pending = fixture.docs.find((doc) => doc._id === first._id) as ApproveRequest
    pending.approved = true
    const secondDecision = await planApprovalDecision(planner, execution, second, true, {})
    expect(secondDecision.ok).toBe(false)
    if (!secondDecision.ok) {
      expect(secondDecision.missing).toEqual(['approveNote'])
    }
  })
})
