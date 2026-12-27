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

import questions, { type Question, type QuestionOption } from '@hcengineering/questions'
import { type Class, type Ref } from '@hcengineering/core'
import { requireCondition } from './error'

export interface NativeQuestion extends Question<{ options: QuestionOption[] }> {
  assessmentData: { correctIndex?: number, correctIndices?: number[], correctOrder?: number[] }
}

export type QuestionContent =
  | { kind: 'single_choice', title: string, options: string[], correctIndex: number }
  | { kind: 'multiple_choice', title: string, options: string[], correctIndices: number[] }
  | { kind: 'ordering', title: string, options: string[], correctOrder: number[] }

export function validateContent (content: QuestionContent): void {
  requireCondition(
    content.title.trim().length > 0 && content.options.length > 0 && content.options.every((o) => o.trim().length > 0),
    'Question title and options must not be empty',
    'invalid_question'
  )
  const indices =
    content.kind === 'single_choice'
      ? [content.correctIndex]
      : content.kind === 'multiple_choice'
        ? content.correctIndices
        : content.correctOrder
  requireCondition(
    indices.length > 0 &&
      indices.every((i) => Number.isInteger(i) && i >= 0 && i < content.options.length) &&
      new Set(indices).size === indices.length,
    'Answer indices must be unique and in range',
    'invalid_question'
  )
  if (content.kind === 'ordering') {
    requireCondition(
      indices.length === content.options.length,
      'Ordering must include every option exactly once',
      'invalid_question'
    )
  }
}

export function questionClass (kind: QuestionContent['kind']): Ref<Class<NativeQuestion>> {
  const ref =
    kind === 'single_choice'
      ? questions.class.SingleChoiceAssessment
      : kind === 'multiple_choice'
        ? questions.class.MultipleChoiceAssessment
        : questions.class.OrderingAssessment
  return ref
}

export function toNative (content: QuestionContent): Pick<NativeQuestion, 'title' | 'questionData' | 'assessmentData'> {
  validateContent(content)
  const assessmentData: NativeQuestion['assessmentData'] = {}
  if (content.kind === 'single_choice') assessmentData.correctIndex = content.correctIndex
  if (content.kind === 'multiple_choice') assessmentData.correctIndices = content.correctIndices
  if (content.kind === 'ordering') {
    assessmentData.correctOrder = content.options.map((_, index) => content.correctOrder.indexOf(index) + 1)
  }
  return {
    title: content.title,
    questionData: { options: content.options.map((label) => ({ label })) },
    assessmentData
  }
}

export function fromNative (question: Question<unknown>): QuestionContent {
  const doc = question as NativeQuestion
  requireCondition(
    Array.isArray(doc.questionData?.options) && doc.assessmentData !== undefined,
    'Unsupported question data',
    'unsupported_question'
  )
  const common = { title: doc.title, options: doc.questionData.options.map((o) => o.label) }
  let content: QuestionContent
  if (doc._class === questions.class.SingleChoiceAssessment) {
    requireCondition(typeof doc.assessmentData.correctIndex === 'number', 'Invalid answer key', 'invalid_question')
    content = { ...common, kind: 'single_choice', correctIndex: doc.assessmentData.correctIndex }
  } else if (doc._class === questions.class.MultipleChoiceAssessment) {
    requireCondition(Array.isArray(doc.assessmentData.correctIndices), 'Invalid answer key', 'invalid_question')
    content = { ...common, kind: 'multiple_choice', correctIndices: doc.assessmentData.correctIndices }
  } else {
    requireCondition(
      doc._class === questions.class.OrderingAssessment && Array.isArray(doc.assessmentData.correctOrder),
      'Unsupported question type',
      'unsupported_question'
    )
    const positions = doc.assessmentData.correctOrder
    requireCondition(
      positions.length === common.options.length &&
        new Set(positions).size === positions.length &&
        positions.every((p) => Number.isInteger(p) && p >= 1 && p <= positions.length),
      'Invalid ordering answer key',
      'invalid_question'
    )
    content = {
      ...common,
      kind: 'ordering',
      correctOrder: positions.map((_, index) => index).sort((a, b) => positions[a] - positions[b])
    }
  }
  validateContent(content)
  return content
}
