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

import contact, { type Employee } from '@hcengineering/contact'
import { type AccountUuid, type ApplyOperations, type DocumentQuery, type Ref, SortingOrder } from '@hcengineering/core'
import notification from '@hcengineering/notification'
import training, {
  type Training,
  type TrainingAttempt,
  type TrainingRequest,
  TrainingAttemptState,
  TrainingState
} from '@hcengineering/training'
import { requireCondition } from './error'
import {
  canCreateTraining,
  canSendTrainingReminder,
  canViewTrainingRequest,
  requireResults,
  requireSentRequests
} from './access'
import { hasPermission, type TrainingAccess, type TrainingContext, type TrainingWriteOptions } from './context'
import { normalizeDueDate, resolveRecipients } from './recipients'
import { loadTraining } from './training'
import { page, requestDetails, type TrainingRequestDetails } from './view-models'

export async function loadRequest (ctx: TrainingContext, id: string): Promise<TrainingRequest> {
  const doc = await ctx.client.findOne(training.class.TrainingRequest, { _id: id as Ref<TrainingRequest> })
  requireCondition(doc !== undefined && doc.collection === 'requests', 'Training request not found', 'not_found')
  const parent = await loadTraining(ctx, doc.attachedTo)
  requireCondition(
    doc.attachedToClass === parent._class && doc.space === parent.space,
    'Invalid request parent',
    'not_found'
  )
  return doc
}

export async function createTrainingRequest (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  data: {
    traineeIds?: string[]
    roleIds?: string[]
    dueDate?: string | number | null
    maxAttempts?: number | null
  },
  options?: TrainingWriteOptions
): Promise<Ref<TrainingRequest>> {
  requireCondition(doc.state === TrainingState.Released, 'Only published trainings may be assigned', 'invalid_state')
  requireCondition(
    doc.owner === access.employee ||
      hasPermission(access, training.permission.CreateRequestOnSomeoneElsesTraining, doc.space),
    'Training assignment permission is required'
  )
  const dueDate = normalizeDueDate(data.dueDate)
  requireCondition(
    data.maxAttempts === undefined ||
      data.maxAttempts === null ||
      (Number.isInteger(data.maxAttempts) && data.maxAttempts >= 1),
    'Max attempts must be a positive integer or null',
    'invalid_input'
  )
  const trainees = await resolveRecipients(ctx, access, data.traineeIds ?? [], data.roleIds ?? [])
  requireCondition(trainees.length > 0, 'An assignment must resolve to at least one employee', 'invalid_recipient')
  options?.guard?.(doc)
  return await ops.addCollection(training.class.TrainingRequest, doc.space, doc._id, doc._class, 'requests', {
    owner: access.employee,
    trainees,
    dueDate,
    maxAttempts: data.maxAttempts ?? null,
    attempts: 0,
    canceledOn: null,
    canceledBy: null
  })
}

export async function updateTrainingRequestTrainees (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  request: TrainingRequest,
  traineeIds: string[],
  options?: TrainingWriteOptions
): Promise<Ref<TrainingRequest>> {
  requireCondition(request.owner === access.employee, 'Only the assignment owner may change recipients')
  const trainees = await resolveRecipients(ctx, access, traineeIds)
  options?.guard?.(request)
  await ops.update(request, { trainees }, false, Math.max(Date.now(), request.modifiedOn + 1))
  return request._id
}

export async function cancelTrainingRequest (
  ops: ApplyOperations,
  access: TrainingAccess,
  request: TrainingRequest,
  options?: TrainingWriteOptions
): Promise<Ref<TrainingRequest>> {
  requireCondition(request.owner === access.employee, 'Only the assignment owner may cancel it')
  requireCondition(request.canceledOn === null, 'Assignment is already canceled', 'invalid_state')
  options?.guard?.(request)
  await ops.update(
    request,
    { canceledOn: Date.now(), canceledBy: access.employee },
    false,
    Math.max(Date.now(), request.modifiedOn + 1)
  )
  return request._id
}

export async function sendTrainingRequestReminder (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  request: TrainingRequest,
  options?: TrainingWriteOptions
): Promise<{ id: Ref<TrainingRequest>, recipientCount: number, queued: boolean }> {
  requireCondition(request.canceledOn === null, 'Assignment is canceled', 'invalid_state')
  requireCondition(canSendTrainingReminder(access, request), 'Reminder permission is required')
  options?.guard?.(request)
  const passed = await ctx.client.findAll(training.class.TrainingAttempt, {
    attachedTo: request._id,
    attachedToClass: request._class,
    collection: 'attempts',
    state: TrainingAttemptState.Passed
  })
  const completed = new Set(passed.map((a) => a.owner))
  const refs = request.trainees.filter((id) => !completed.has(id))
  const employees =
    refs.length === 0 ? [] : await ctx.client.findAll<Employee>(contact.mixin.Employee, { _id: { $in: refs } })
  const targets = [
    ...new Set(employees.map((e) => e.personUuid).filter((id): id is AccountUuid => id !== undefined && id !== null))
  ]
  if (targets.length === 0) return { id: request._id, recipientCount: 0, queued: false }
  await ops.createDoc(notification.class.OnDemandNotification, request.space, {
    targets,
    objectId: request._id,
    objectClass: request._class,
    objectSpace: request.space,
    notificationType: training.ids.TrainingDeadlineReminder,
    header: training.string.TrainingDeadlineReminder,
    message: training.string.TrainingDeadlineReminder,
    icon: training.icon.TrainingRequest
  })
  return { id: request._id, recipientCount: targets.length, queued: true }
}

export async function searchTrainingRequests (
  ctx: TrainingContext,
  access: TrainingAccess,
  doc: Training,
  args: {
    ownerId?: string
    canceled?: boolean
    offset?: number
    limit?: number
  }
): Promise<{ items: TrainingRequestDetails[], total: number, nextOffset: number | null }> {
  requireSentRequests(access, doc)
  const query: DocumentQuery<TrainingRequest> = {
    attachedTo: doc._id,
    attachedToClass: doc._class,
    space: doc.space,
    collection: 'requests'
  }
  if (args.ownerId !== undefined) query.owner = args.ownerId as Ref<Employee>
  if (!hasPermission(access, training.permission.ViewSomeoneElsesSentRequest, doc.space)) {
    if (args.ownerId !== undefined && args.ownerId !== access.employee) return page([], args.offset, args.limit)
    query.owner = access.employee
  }
  const requests = await ctx.client.findAll(training.class.TrainingRequest, query, {
    sort: { _id: SortingOrder.Ascending }
  })
  return page(
    requests
      .filter((r) => args.canceled === undefined || (r.canceledOn !== null) === args.canceled)
      .map(requestDetails),
    args.offset,
    args.limit
  )
}

export async function getTrainingRequest (
  ctx: TrainingContext,
  access: TrainingAccess,
  request: TrainingRequest
): Promise<TrainingRequest> {
  requireCondition(canViewTrainingRequest(access, request), 'Organizer access to this assignment is required')
  return await loadRequest(ctx, request._id)
}

function resultAttemptState (state: TrainingAttemptState): 'draft' | 'failed' | 'passed' {
  return state === TrainingAttemptState.Passed ? 'passed' : state === TrainingAttemptState.Failed ? 'failed' : 'draft'
}

export interface TrainingResultAttempt {
  id: Ref<TrainingAttempt>
  sequence: number
  state: 'draft' | 'failed' | 'passed'
  score: number | null
  submittedOn: number | null
}

export interface TrainingResultRow {
  requestId: Ref<TrainingRequest>
  traineeId: Ref<Employee>
  state: 'pending' | 'draft' | 'failed' | 'passed'
  canceled: boolean
  overdue: boolean
  attempts: TrainingResultAttempt[]
}

export interface TrainingResultsSummary {
  assigned: number
  pending: number
  draft: number
  failed: number
  passed: number
  canceled: number
  overdue: number
}

export interface TrainingResultsPage {
  items: TrainingResultRow[]
  total: number
  nextOffset: number | null
  summary: TrainingResultsSummary
}

export async function getTrainingResults (
  ctx: TrainingContext,
  access: TrainingAccess,
  doc: Training,
  args: {
    requestId?: string
    traineeId?: string
    offset?: number
    limit?: number
  }
): Promise<TrainingResultsPage> {
  requireResults(access, doc)
  const query: DocumentQuery<TrainingRequest> = {
    attachedTo: doc._id,
    attachedToClass: doc._class,
    collection: 'requests',
    space: doc.space
  }
  if (!hasPermission(access, training.permission.ViewSomeoneElsesTraineesResults, doc.space)) {
    query.owner = access.employee
  }
  if (args.requestId !== undefined) query._id = args.requestId as Ref<TrainingRequest>
  const requests = await ctx.client.findAll(training.class.TrainingRequest, query, {
    sort: { _id: SortingOrder.Ascending }
  })
  if (args.requestId !== undefined) {
    requireCondition(requests.length > 0, 'Assignment not found or not accessible', 'not_found')
  }
  const rows: TrainingResultRow[] = []
  for (const request of requests) {
    const attempts = await ctx.client.findAll(
      training.class.TrainingAttempt,
      {
        attachedTo: request._id,
        attachedToClass: request._class,
        collection: 'attempts',
        space: request.space
      },
      { sort: { seqNumber: SortingOrder.Ascending, _id: SortingOrder.Ascending } }
    )
    for (const trainee of [...request.trainees].sort()) {
      if (args.traineeId !== undefined && args.traineeId !== trainee) continue
      const own = attempts.filter((a) => a.owner === trainee)
      const latest = own[own.length - 1]
      const state: 'pending' | 'draft' | 'failed' | 'passed' =
        latest === undefined
          ? 'pending'
          : latest.state === TrainingAttemptState.Failed &&
              (request.maxAttempts === null || latest.seqNumber < request.maxAttempts)
            ? 'pending'
            : resultAttemptState(latest.state)
      rows.push({
        requestId: request._id,
        traineeId: trainee,
        state,
        canceled: request.canceledOn !== null,
        overdue:
          request.canceledOn === null && request.dueDate !== null && request.dueDate < Date.now() && state !== 'passed',
        attempts: own.map((a) => ({
          id: a._id,
          sequence: a.seqNumber,
          state: resultAttemptState(a.state),
          score: a.score,
          submittedOn: a.submittedOn
        }))
      })
    }
  }
  const summary: TrainingResultsSummary = {
    assigned: rows.length,
    pending: 0,
    draft: 0,
    failed: 0,
    passed: 0,
    canceled: 0,
    overdue: 0
  }
  for (const row of rows) {
    summary[row.state]++
    if (row.canceled) summary.canceled++
    if (row.overdue) summary.overdue++
  }
  return { ...page(rows, args.offset, args.limit), summary }
}

export interface AssignmentTarget {
  id: string
  kind: 'employee' | 'role'
  name: string
}

export async function findAssignmentTargets (
  ctx: TrainingContext,
  access: TrainingAccess,
  args: {
    doc?: Training
    query?: string
    kind?: 'employee' | 'role'
    offset?: number
    limit?: number
  }
): Promise<{ items: AssignmentTarget[], total: number, nextOffset: number | null }> {
  if (args.doc !== undefined) {
    requireCondition(
      args.doc.state === TrainingState.Released &&
        (args.doc.owner === access.employee ||
          hasPermission(access, training.permission.CreateRequestOnSomeoneElsesTraining, args.doc.space)),
      'Assignment permission is required'
    )
  } else {
    requireCondition(canCreateTraining(access), 'Training author permission is required')
  }
  const text = (args.query ?? '').toLocaleLowerCase()
  const employees =
    args.kind === 'role'
      ? []
      : await ctx.client.findAll<Employee>(
          contact.mixin.Employee,
          { active: true },
          { sort: { name: SortingOrder.Ascending, _id: SortingOrder.Ascending } }
        )
  const items: AssignmentTarget[] = employees.map((e) => ({
    id: e._id,
    kind: 'employee',
    name: e.name
  }))
  if (args.kind !== 'employee') {
    items.push(...(access.roles ?? []).map((r) => ({ id: r._id, kind: 'role' as const, name: r.name })))
  }
  items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return page(
    items.filter((i) => i.name.toLocaleLowerCase().includes(text)),
    args.offset,
    args.limit
  )
}
