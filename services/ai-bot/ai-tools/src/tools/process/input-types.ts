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

import type {
  AnyAttribute,
  Class,
  Client,
  Doc,
  DocumentQuery,
  Hierarchy,
  ModelDb,
  PersonId,
  Ref,
  Type
} from '@hcengineering/core'
import type { ContextId, ExecutionContext } from '@hcengineering/process'
import type { AttributeType } from '../shared'
import type { ResolvedUserResult } from './selection-space'

export interface ProcessInputBranch {
  decision?: 'approve' | 'reject'
  transitionId?: string
  toStateId?: string
  toStateTitle?: string
}

export interface ProcessInputDescriptor {
  key: string
  name: string
  type: AttributeType
  required: boolean
  multiple?: boolean
  selectionSpace?: string
  classParent?: string
  value?: unknown
  prefilled?: boolean
  branches?: ProcessInputBranch[]
}

export interface InvalidProcessInput {
  key: string
  reason: string
  message: string
  allowedValues?: string[]
  index?: number
}

export interface ProcessInputsFailure {
  ok: false
  inputs: ProcessInputDescriptor[]
  missing: string[]
  invalid: InvalidProcessInput[]
}

export interface TransitionPlanSuccess {
  ok: true
  context: ExecutionContext
  changed: boolean
  contextToSave?: ExecutionContext
}

export type TransitionPlanResult = TransitionPlanSuccess | ProcessInputsFailure

export interface ProcessPlannerContext {
  client: Client
  hierarchy: Hierarchy
  model: ModelDb
  user: PersonId
}

export interface ValueRule {
  type?: Type<unknown>
  required: boolean
  attribute?: AnyAttribute
  special?: 'class'
  classParent?: Ref<Class<Doc>>
  docQuery?: DocumentQuery<Doc>
}

export interface PlannedField {
  key: string
  descriptor: ProcessInputDescriptor
  kind: 'result' | 'request' | 'virtual'
  internalId: string
  rule: ValueRule
  result?: ResolvedUserResult
  virtual?: { contextId: ContextId, attrName: string }
}
