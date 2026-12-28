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

import { type Employee } from '@hcengineering/contact'
import { type Ref, type TypedSpace } from '@hcengineering/core'
import { type Question } from '@hcengineering/questions'
import training, { type Training, type TrainingRequest, TrainingState } from '@hcengineering/training'
import { requireCondition } from './error'
import { hasPermission, type TrainingAccess } from './context'

export function canCreateTraining (access: TrainingAccess, space: Ref<TypedSpace> = training.space.Trainings): boolean {
  return hasPermission(access, training.permission.CreateTraining, space)
}

export function canViewTraining (access: TrainingAccess, doc: Training): boolean {
  return (
    doc.owner === access.employee ||
    hasPermission(access, training.permission.ViewSomeoneElsesTrainingOverview, doc.space)
  )
}

export function requireView (access: TrainingAccess, doc: Training): void {
  requireCondition(canViewTraining(access, doc), 'Training author access is required')
}

export function canUpdateTrainingOverview (access: TrainingAccess, doc: Training): boolean {
  return doc.state === TrainingState.Draft && doc.owner === access.employee
}

export function canUpdateTrainingQuestions (access: TrainingAccess, doc: Training): boolean {
  return doc.state === TrainingState.Draft && doc.owner === access.employee
}

export function canDeleteTraining (access: TrainingAccess, doc: Training): boolean {
  return doc.state === TrainingState.Draft && doc.owner === access.employee
}

export function canReleaseTraining (access: TrainingAccess, doc: Training): boolean {
  return doc.owner === access.employee && doc.state === TrainingState.Draft
}

export function requireDraftOwner (access: TrainingAccess, doc: Training): void {
  requireCondition(doc.owner === access.employee, 'Only the training owner may change it')
  requireCondition(doc.state === TrainingState.Draft, 'Only drafts may be changed', 'invalid_state')
}

export function canViewTrainingQuestions (access: TrainingAccess, doc: Training): boolean {
  return (
    canViewTraining(access, doc) &&
    (doc.owner === access.employee ||
      hasPermission(access, training.permission.ViewSomeoneElsesTrainingQuestions, doc.space))
  )
}

export function requireQuestions (access: TrainingAccess, doc: Training): void {
  requireView(access, doc)
  requireCondition(
    doc.owner === access.employee ||
      hasPermission(access, training.permission.ViewSomeoneElsesTrainingQuestions, doc.space),
    'Training question access is required'
  )
}

export function canViewTrainingRequest (access: TrainingAccess, doc: TrainingRequest): boolean {
  return (
    doc.owner === access.employee || hasPermission(access, training.permission.ViewSomeoneElsesSentRequest, doc.space)
  )
}

export function canViewTrainingSentRequests (access: TrainingAccess, doc: Training): boolean {
  return (
    canViewTraining(access, doc) &&
    doc.releasedOn !== null &&
    (doc.owner === access.employee || hasPermission(access, training.permission.ViewSomeoneElsesSentRequest, doc.space))
  )
}

export function requireSentRequests (access: TrainingAccess, doc: Training): void {
  requireView(access, doc)
  requireCondition(
    doc.releasedOn !== null &&
      (doc.owner === access.employee ||
        hasPermission(access, training.permission.ViewSomeoneElsesSentRequest, doc.space)),
    'Sent assignment access is required'
  )
}

export function canViewTrainingTraineesResults (access: TrainingAccess, doc: Training): boolean {
  return (
    canViewTraining(access, doc) &&
    doc.releasedOn !== null &&
    (doc.owner === access.employee ||
      hasPermission(access, training.permission.ViewSomeoneElsesTraineesResults, doc.space))
  )
}

export function requireResults (access: TrainingAccess, doc: Training): void {
  requireView(access, doc)
  requireCondition(doc.releasedOn !== null, 'Training has not been published', 'invalid_state')
  requireCondition(
    doc.owner === access.employee ||
      hasPermission(access, training.permission.ViewSomeoneElsesTraineesResults, doc.space),
    'Training results access is required'
  )
}

export function canCreateTrainingRequest (access: TrainingAccess, doc: Training): boolean {
  return (
    doc.state === TrainingState.Released &&
    (doc.owner === access.employee ||
      hasPermission(access, training.permission.CreateRequestOnSomeoneElsesTraining, doc.space))
  )
}

export function canSendTrainingReminder (access: TrainingAccess, request: TrainingRequest): boolean {
  return (
    request.canceledOn === null &&
    (request.owner === access.employee ||
      hasPermission(access, training.permission.SendTrainingRequestReminder, request.space))
  )
}

export function canCancelTrainingRequest (access: TrainingAccess, request: TrainingRequest): boolean {
  return request.canceledOn === null && request.owner === access.employee
}

export function canUpdateTrainingRequest (access: TrainingAccess, request: TrainingRequest): boolean {
  return request.owner === access.employee
}

export function canChangeTrainingOwner (access: TrainingAccess, doc: Training): boolean {
  return (
    doc.owner === access.employee &&
    hasPermission(access, training.permission.ChangeSomeoneElsesTrainingOwner, doc.space)
  )
}

export function canChangeTrainingRequestOwner (access: TrainingAccess, request: TrainingRequest): boolean {
  return (
    request.owner === access.employee ||
    hasPermission(access, training.permission.ChangeSomeoneElsesSentRequestOwner, request.space)
  )
}

export function canViewTrainingIncomingRequests (access: TrainingAccess, doc: Training): boolean {
  return canViewTraining(access, doc) && doc.releasedOn !== null
}

export function canViewTrainingMyResults (access: TrainingAccess, doc: Training): boolean {
  return canViewTraining(access, doc) && doc.releasedOn !== null
}

export function canUpdateQuestion (question: Question<unknown>, employee: Ref<Employee>): boolean {
  return question.owner === employee && (question.releasedOn === null || question.releasedOn > Date.now())
}

export function requireEditableQuestion (access: TrainingAccess, question: Question<unknown>): void {
  requireCondition(
    canUpdateQuestion(question, access.employee),
    'Only the question owner may change an unreleased question'
  )
}
