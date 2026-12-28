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

import attachment from '@hcengineering/attachment'
import { type Employee } from '@hcengineering/contact'
import core, {
  type ApplyOperations,
  type AttachedData,
  type DocumentQuery,
  type DocumentUpdate,
  type Ref,
  type Sequence,
  SortingOrder
} from '@hcengineering/core'
import questions, { type Question } from '@hcengineering/questions'
import training, { trainingPrefix, type Training, TrainingState } from '@hcengineering/training'
import { requireCondition } from './error'
import { canCreateTraining, canUpdateQuestion, requireDraftOwner, requireQuestions } from './access'
import { hasPermission, type TrainingAccess, type TrainingContext, type TrainingWriteOptions } from './context'
import { page, trainingSummary, type TrainingSummary } from './view-models'

export async function loadTraining (ctx: TrainingContext, id: string): Promise<Training> {
  const doc = await ctx.client.findOne(training.class.Training, { _id: id as Ref<Training> })
  requireCondition(doc !== undefined && doc.state !== TrainingState.Deleted, 'Training not found', 'not_found')
  return doc
}

export async function findQuestions (ctx: TrainingContext, parent: Training): Promise<Array<Question<unknown>>> {
  return await ctx.client.findAll(
    questions.class.Question,
    {
      attachedTo: parent._id,
      attachedToClass: parent._class,
      collection: 'questions',
      space: parent.space
    },
    { sort: { rank: SortingOrder.Ascending, _id: SortingOrder.Ascending } }
  )
}

export async function nextTrainingSequence (ctx: TrainingContext): Promise<number> {
  const sequence = await ctx.client.findOne(core.class.Sequence, { attachedTo: training.class.Training })
  requireCondition(sequence !== undefined, 'Training sequence not found', 'not_found')
  const result = await ctx.client.update(sequence, { $inc: { sequence: 1 } }, true)
  const updated = result as { object: Sequence }
  return updated.object.sequence
}

export async function nextTrainingCode (ctx: TrainingContext): Promise<string> {
  return `${trainingPrefix}-${await nextTrainingSequence(ctx)}`
}

export async function touchTraining (ops: ApplyOperations, doc: Training): Promise<void> {
  await ops.update(doc, { title: doc.title }, false, Math.max(Date.now(), doc.modifiedOn + 1))
}

export async function releaseQuestions (
  ctx: TrainingContext,
  ops: ApplyOperations,
  parent: Training,
  employee: Ref<Employee>,
  options?: TrainingWriteOptions
): Promise<void> {
  for (const question of await findQuestions(ctx, parent)) {
    if (!canUpdateQuestion(question, employee)) continue
    options?.guard?.(question)
    await ops.update(question, {
      releasedBy: question.releasedBy ?? employee,
      releasedOn: question.releasedOn ?? Date.now()
    })
  }
}

export async function copyTrainingAttachments (
  ctx: TrainingContext,
  ops: ApplyOperations,
  from: Training,
  to: Ref<Training>,
  options?: TrainingWriteOptions
): Promise<void> {
  const attachments = await ctx.client.findAll(attachment.class.Attachment, {
    attachedTo: from._id,
    attachedToClass: from._class,
    collection: 'attachments',
    space: from.space
  })
  for (const item of attachments) {
    options?.guard?.(item)
    await ops.addCollection(item._class, item.space, to, from._class, 'attachments', {
      name: item.name,
      file: item.file,
      type: item.type,
      size: item.size,
      lastModified: item.lastModified
    })
  }
}

export async function copyTrainingQuestions (
  ctx: TrainingContext,
  ops: ApplyOperations,
  from: Training,
  to: Ref<Training>,
  employee: Ref<Employee>,
  options?: TrainingWriteOptions
): Promise<void> {
  const ignored = new Set([
    ...ctx.hierarchy.getAllAttributes(core.class.AttachedDoc).keys(),
    'owner',
    'releasedBy',
    'releasedOn'
  ])
  for (const question of await findQuestions(ctx, from)) {
    options?.guard?.(question)
    const attributes = Object.fromEntries(Object.entries(question).filter(([key]) => !ignored.has(key)))
    const data: AttachedData<Question<unknown>> = {
      ...(attributes as AttachedData<Question<unknown>>),
      owner: employee,
      releasedOn: null,
      releasedBy: null
    }
    await ops.addCollection(question._class, from.space, to, from._class, 'questions', data)
  }
}

export interface CreateTrainingInput {
  title: string
  description: Training['description']
  passingScore: number
}

export async function createTraining (
  ctx: TrainingContext,
  access: TrainingAccess,
  ops: ApplyOperations,
  data: CreateTrainingInput,
  options?: TrainingWriteOptions & { code?: string }
): Promise<Ref<Training>> {
  requireCondition(canCreateTraining(access), 'Training creation permission is required')
  requireCondition(data.title.trim().length > 0, 'Title must not be empty', 'invalid_input')
  const code = options?.code ?? (await nextTrainingCode(ctx))
  ops.notMatch(training.class.Training, { space: training.space.Trainings, code })
  return await ops.createDoc(training.class.Training, training.space.Trainings, {
    title: data.title,
    description: data.description,
    passingScore: data.passingScore,
    code,
    revision: 1,
    state: TrainingState.Draft,
    owner: access.employee,
    author: access.employee,
    attachments: 0,
    questions: 0,
    requests: 0,
    releasedOn: null,
    releasedBy: null
  })
}

export async function updateTraining (
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  update: { title?: string, description?: Training['description'], passingScore?: number },
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireDraftOwner(access, doc)
  const patch: DocumentUpdate<Training> = {}
  if (update.title !== undefined) {
    requireCondition(update.title.trim().length > 0, 'Title must not be empty', 'invalid_input')
    patch.title = update.title
  }
  if (update.description !== undefined) patch.description = update.description
  if (update.passingScore !== undefined) patch.passingScore = update.passingScore
  requireCondition(Object.keys(patch).length > 0, 'At least one editable field is required', 'invalid_input')
  options?.guard?.(doc)
  await ops.update(doc, patch, false, Math.max(Date.now(), doc.modifiedOn + 1))
  return doc._id
}

export async function deleteTraining (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireDraftOwner(access, doc)
  options?.guard?.(doc)
  await ops.update(doc, { state: TrainingState.Deleted }, false, Math.max(Date.now(), doc.modifiedOn + 1))
  await releaseQuestions(ctx, ops, doc, access.employee, options)
  return doc._id
}

export async function publishTraining (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireDraftOwner(access, doc)
  const releases = await ctx.client.findAll(training.class.Training, {
    space: doc.space,
    code: doc.code,
    state: TrainingState.Released
  })
  for (const previous of releases) {
    options?.guard?.(previous)
    await ops.update(previous, { state: TrainingState.Archived })
    await releaseQuestions(ctx, ops, previous, access.employee, options)
  }
  options?.guard?.(doc)
  await ops.update(
    doc,
    {
      state: TrainingState.Released,
      releasedOn: Date.now(),
      releasedBy: access.employee,
      author: access.employee
    },
    false,
    Math.max(Date.now(), doc.modifiedOn + 1)
  )
  await releaseQuestions(ctx, ops, doc, access.employee, options)
  return doc._id
}

export async function duplicateTraining (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireCondition(
    hasPermission(access, training.permission.CreateTraining, doc.space),
    'Training creation permission is required'
  )
  requireQuestions(access, doc)
  options?.guard?.(doc)
  const code = await nextTrainingCode(ctx)
  ops.notMatch(training.class.Training, { space: doc.space, code })
  const id = await ops.createDoc(training.class.Training, doc.space, {
    title: doc.title,
    description: doc.description,
    passingScore: doc.passingScore,
    code,
    revision: 1,
    state: TrainingState.Draft,
    owner: access.employee,
    author: access.employee,
    attachments: 0,
    questions: 0,
    requests: 0,
    releasedOn: null,
    releasedBy: null
  })
  await copyTrainingAttachments(ctx, ops, doc, id, options)
  await copyTrainingQuestions(ctx, ops, doc, id, access.employee, options)
  return id
}

export async function createTrainingRevision (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireCondition(
    hasPermission(access, training.permission.CreateTraining, doc.space),
    'Training creation permission is required'
  )
  requireCondition(doc.owner === access.employee, 'Only the training owner may create a revision')
  requireCondition(doc.state === TrainingState.Released, 'Only a published training may be revised', 'invalid_state')
  options?.guard?.(doc)
  ops.notMatch(training.class.Training, { space: doc.space, code: doc.code, state: TrainingState.Draft })
  const revisions = await ctx.client.findAll(
    training.class.Training,
    { space: doc.space, code: doc.code },
    { sort: { revision: SortingOrder.Descending }, limit: 1 }
  )
  requireCondition(revisions[0] !== undefined, 'Latest training revision not found', 'not_found')
  const id = await ops.createDoc(training.class.Training, doc.space, {
    title: doc.title,
    description: doc.description,
    passingScore: doc.passingScore,
    code: doc.code,
    revision: revisions[0].revision + 1,
    state: TrainingState.Draft,
    owner: access.employee,
    author: access.employee,
    attachments: 0,
    questions: 0,
    requests: 0,
    releasedOn: null,
    releasedBy: null
  })
  await copyTrainingAttachments(ctx, ops, doc, id, options)
  await copyTrainingQuestions(ctx, ops, doc, id, access.employee, options)
  return id
}

export async function searchTrainings (
  ctx: TrainingContext,
  access: TrainingAccess,
  args: {
    query?: string
    code?: string
    ownerId?: string
    state?: 'draft' | 'released' | 'archived'
    offset?: number
    limit?: number
  }
): Promise<{ items: TrainingSummary[], total: number, nextOffset: number | null }> {
  const state =
    args.state === 'archived'
      ? TrainingState.Archived
      : args.state === 'released'
        ? TrainingState.Released
        : TrainingState.Draft
  const query: DocumentQuery<Training> = {
    space: training.space.Trainings,
    state: args.state === undefined ? { $in: [TrainingState.Draft, TrainingState.Released] } : state
  }
  if (args.code !== undefined) query.code = args.code
  if (args.ownerId !== undefined) query.owner = args.ownerId as Ref<Employee>
  if (!hasPermission(access, training.permission.ViewSomeoneElsesTrainingOverview, training.space.Trainings)) {
    if (args.ownerId !== undefined && args.ownerId !== access.employee) return page([], args.offset, args.limit)
    query.owner = access.employee
  }
  const docs = await ctx.client.findAll(training.class.Training, query, {
    sort: { code: SortingOrder.Ascending, revision: SortingOrder.Descending, _id: SortingOrder.Ascending }
  })
  const text = (args.query ?? '').toLocaleLowerCase()
  return page(
    docs.filter((d) => d.title.toLocaleLowerCase().includes(text)).map(trainingSummary),
    args.offset,
    args.limit
  )
}
