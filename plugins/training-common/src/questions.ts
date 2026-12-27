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

import { type ApplyOperations, type Ref } from '@hcengineering/core'
import { LexoRank } from 'lexorank'
import { type Question } from '@hcengineering/questions'
import { type Training } from '@hcengineering/training'
import { requireCondition } from './error'
import { requireDraftOwner, requireEditableQuestion, requireQuestions } from './access'
import { type TrainingAccess, type TrainingContext, type TrainingWriteOptions } from './context'
import {
  validateContent,
  toNative,
  fromNative,
  questionClass,
  type QuestionContent,
  type NativeQuestion
} from './question-data'
import { findQuestions, touchTraining } from './training'

export async function listTrainingQuestions (
  ctx: TrainingContext,
  access: TrainingAccess,
  doc: Training
): Promise<{ items: Array<{ id: string, modifiedOn: number, content: QuestionContent }>, trainingModifiedOn: number }> {
  requireQuestions(access, doc)
  const items = await findQuestions(ctx, doc)
  return {
    items: items.map((q) => ({ id: q._id, modifiedOn: q.modifiedOn, content: fromNative(q) })),
    trainingModifiedOn: doc.modifiedOn
  }
}

export async function createTrainingQuestion (
  ctx: TrainingContext,
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  content: QuestionContent
): Promise<Ref<Question<unknown>>> {
  requireDraftOwner(access, doc)
  validateContent(content)
  const data = toNative(content)
  const items = await findQuestions(ctx, doc)
  const last = items[items.length - 1]
  const rank = last === undefined ? LexoRank.middle().toString() : LexoRank.parse(last.rank).genNext().toString()
  const id = await ops.addCollection(questionClass(content.kind), doc.space, doc._id, doc._class, 'questions', {
    ...data,
    rank,
    owner: access.employee,
    releasedOn: null,
    releasedBy: null
  })
  await touchTraining(ops, doc)
  return id
}

export async function updateTrainingQuestion (
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  question: Question<unknown>,
  content: QuestionContent,
  options?: TrainingWriteOptions
): Promise<Ref<Question<unknown>>> {
  requireDraftOwner(access, doc)
  requireEditableQuestion(access, question)
  options?.guard?.(question)
  requireCondition(
    question._class === questionClass(content.kind),
    'Question type cannot be changed; create another question instead',
    'invalid_question'
  )
  const data = toNative(content)
  const native = question as NativeQuestion
  await ops.update(native, data, false, Math.max(Date.now(), question.modifiedOn + 1))
  await touchTraining(ops, doc)
  return question._id
}

export async function deleteTrainingQuestion (
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  question: Question<unknown>,
  options?: TrainingWriteOptions
): Promise<Ref<Question<unknown>>> {
  requireDraftOwner(access, doc)
  requireEditableQuestion(access, question)
  options?.guard?.(question)
  await ops.remove(question)
  await touchTraining(ops, doc)
  return question._id
}

export function orderQuestions (items: Question<unknown>[], orderedIds: string[]): Question<unknown>[] {
  const byId = new Map(items.map((q) => [q._id as string, q]))
  requireCondition(
    orderedIds.length === items.length &&
      new Set(orderedIds).size === items.length &&
      orderedIds.every((id) => byId.has(id)),
    'Order must contain every training question exactly once',
    'invalid_question_order'
  )
  return orderedIds.map((id) => {
    const question = byId.get(id)
    requireCondition(question !== undefined, 'Question not found', 'not_found')
    return question
  })
}

export async function reorderTrainingQuestions (
  ops: ApplyOperations,
  access: TrainingAccess,
  doc: Training,
  ordered: Question<unknown>[],
  options?: TrainingWriteOptions
): Promise<Ref<Training>> {
  requireDraftOwner(access, doc)
  let rank = LexoRank.middle()
  for (const question of ordered) {
    requireEditableQuestion(access, question)
    options?.guard?.(question)
    await ops.update(question, { rank: rank.toString() }, false, Math.max(Date.now(), question.modifiedOn + 1))
    rank = rank.genNext()
  }
  await touchTraining(ops, doc)
  return doc._id
}
