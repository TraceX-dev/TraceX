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

import { type Card } from '@hcengineering/card'
import core, {
  type AnyAttribute,
  type Client,
  type Doc,
  type DocumentUpdate,
  findProperty,
  getObjectValue,
  type Hierarchy,
  isAttributeVisible,
  matchQuery,
  type Ref,
  type Relation,
  TxProcessor
} from '@hcengineering/core'
import process, {
  type ApproveRequest,
  ExecutionStatus,
  parseContext,
  type Execution,
  type Process,
  type ProcessToDo,
  type SelectedUserRequest,
  type State,
  type Transition,
  type Trigger
} from '@hcengineering/process'
import { isEmptyMarkup } from '@hcengineering/text-core'
import { isRequiredValueFilled } from './visibility'

function checkResult (context: Record<string, any>, results: Record<string, any> | undefined): boolean {
  if (results === undefined) return true
  for (const [key, value] of Object.entries(results)) {
    const res = findProperty([context as unknown as Doc], key, value)
    if (res.length === 0) return false
  }
  return true
}

function getMarkupParams (processDef: Process, params: Record<string, any>, client: Client): Record<string, any> {
  const markup: Record<string, any> = {}
  for (const [key, value] of Object.entries(params)) {
    const attr = client.getHierarchy().findAttribute(processDef.masterTag, key)
    if (attr?.type?._class === core.class.TypeMarkup) {
      markup[key] = value
    }
  }
  return markup
}

function matchCardCheck (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): boolean {
  let doc = context.card as Doc | undefined
  if (doc === undefined) return false
  const definition = client.getModel().findObject<Process>(execution.process)
  if (definition === undefined) return false
  if (client.getHierarchy().isMixin(definition.masterTag)) {
    doc = client.getHierarchy().as(doc, definition.masterTag)
  }
  if (doc === undefined) return false
  const markup = getMarkupParams(definition, params, client)
  for (const key of Object.keys(markup)) {
    if (isEmptyMarkup((doc as Record<string, any>)[key])) return false
  }
  const res = matchQuery([doc], params, doc._class, client.getHierarchy(), true)
  return res.length > 0
}

function fieldChangesCheck (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): boolean {
  let doc = context.card as Doc | undefined
  if (doc === undefined) return false
  const definition = client.getModel().findObject<Process>(execution.process)
  if (definition === undefined) return false
  if (client.getHierarchy().isMixin(definition.masterTag)) {
    doc = client.getHierarchy().as(doc, definition.masterTag)
  }
  if (doc === undefined) return false
  const operations = (context.operations ?? {}) as DocumentUpdate<Doc>
  const target = Object.keys(params)[0]
  if (target === undefined || !TxProcessor.hasUpdate(operations, target)) return false
  const markup = getMarkupParams(definition, params, client)
  for (const key of Object.keys(markup)) {
    if (isEmptyMarkup((doc as Record<string, any>)[key])) return false
  }
  const res = matchQuery([doc], params, doc._class, client.getHierarchy(), true)
  return res.length > 0
}

function requiredFieldsFilledCheck (
  client: Client,
  execution: Execution,
  _params: Record<string, any>,
  context: Record<string, any>
): boolean {
  let doc = context.card as Card | undefined
  if (doc === undefined) return false
  const definition = client.getModel().findObject<Process>(execution.process)
  if (definition === undefined) return false
  const hierarchy = client.getHierarchy()
  const attributes = Array.from(
    hierarchy.isMixin(definition.masterTag)
      ? hierarchy.getOwnAttributes(definition.masterTag).entries()
      : hierarchy.getAllAttributes(definition.masterTag, core.class.Doc).entries()
  ).filter(([, attr]) => attr.required === true && attr.hidden !== true)
  if (hierarchy.isMixin(definition.masterTag)) {
    doc = hierarchy.as(doc, definition.masterTag)
  }
  if (doc === undefined) return false
  return attributes.every(
    ([key, attr]) =>
      !isAttributeVisible(hierarchy, attr, doc) || isRequiredValueFilled(getObjectValue(key, doc), attr.type)
  )
}

async function subProcessesDoneCheck (client: Client, execution: Execution): Promise<boolean> {
  const res = await client.findOne(process.class.Execution, {
    parentId: execution._id,
    status: ExecutionStatus.Active
  })
  return res === undefined
}

async function subProcessMatchCheck (
  client: Client,
  execution: Execution,
  params: Record<string, any>
): Promise<boolean> {
  const targetProcess = params.process as Ref<Process> | undefined
  if (targetProcess === undefined) return false
  if (params.currentState === undefined) return true
  const subProcesses = await client.findAll(process.class.Execution, {
    parentId: execution._id,
    process: targetProcess
  })
  if (subProcesses.length === 0) return false
  const [predicate, value] = Object.entries(params.currentState as Record<string, unknown>)[0]
  const res = matchQuery(
    subProcesses,
    { currentState: { $in: value as Array<Ref<State>> } },
    process.class.Execution,
    client.getHierarchy(),
    true
  )
  if (predicate === '$all') return res.length === subProcesses.length
  if (predicate === '$in') return res.length > 0
  if (predicate === '$nin') return res.length === 0
  return false
}

function timeTransitionCheck (params: Record<string, any>): boolean {
  if (params.value === undefined) return false
  return typeof params.value === 'number' && params.value <= Date.now()
}

function eventCheck (params: Record<string, any>, context: Record<string, any>): boolean {
  if (params.eventType === undefined) return false
  return context.eventType === params.eventType
}

function relationChangedCheck (
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): boolean {
  const relation = context.relation as Relation | undefined
  if (relation === undefined) return false
  if (params.mode !== undefined && params.mode !== context.relationChange) return false
  if (params.association !== undefined && params.association !== relation.association) return false
  switch (params.direction) {
    case 'A':
      return relation.docB === execution.card
    case 'B':
      return relation.docA === execution.card
    default:
      return relation.docA === execution.card || relation.docB === execution.card
  }
}

async function getApprovalRequests (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): Promise<ApproveRequest[]> {
  const groupId = params._id
  if (typeof groupId !== 'string') return []
  const requests = await client.findAll<ApproveRequest>(process.class.ApproveRequest, {
    execution: execution._id,
    group: groupId
  })
  const contextTodo = context.todo as ApproveRequest | undefined
  if (contextTodo === undefined || contextTodo.group !== groupId) return requests
  const existingIndex = requests.findIndex((request) => request._id === contextTodo._id)
  if (existingIndex === -1) return [...requests, contextTodo]
  return requests.map((request, index) => (index === existingIndex ? { ...request, ...contextTodo } : request))
}

async function approveRequestApproved (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): Promise<boolean> {
  const requests = await getApprovalRequests(client, execution, params, context)
  if (requests.length === 0) return false
  if (requests[0].completionMode === 'any') {
    return (
      requests.some((request) => request.approved === true) && !requests.some((request) => request.approved === false)
    )
  }
  return requests.every((request) => request.approved === true)
}

async function approveRequestRejected (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): Promise<boolean> {
  const requests = await getApprovalRequests(client, execution, params, context)
  return requests.some((request) => request.approved === false)
}

async function todoTransitionCheck (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
): Promise<boolean> {
  if (params._id === undefined) return false
  const todo = context.todo as ProcessToDo | undefined
  if (todo === undefined || (todo._id !== params._id && todo.group !== params._id)) return false
  if (todo.completionMode === 'all' && todo.group !== undefined) {
    const todos = await client.findAll(process.class.ProcessToDo, {
      execution: execution._id,
      group: todo.group
    })
    return todos.length > 0 && todos.every((item) => item._id === todo._id || item.doneOn != null)
  }
  return checkResult(context, params.result)
}

type TriggerHandler = (
  client: Client,
  execution: Execution,
  params: Record<string, any>,
  context: Record<string, any>
) => boolean | Promise<boolean>

const triggerHandlers: Record<string, TriggerHandler> = {
  [process.triggerCheck.MatchCheck]: (client, execution, params, context) =>
    matchCardCheck(client, execution, params, context),
  [process.triggerCheck.FieldChangedCheck]: (client, execution, params, context) =>
    fieldChangesCheck(client, execution, params, context),
  [process.triggerCheck.RequiredFieldsFilledCheck]: (client, execution, params, context) =>
    requiredFieldsFilledCheck(client, execution, params, context),
  [process.triggerCheck.SubProcessesDoneCheck]: (client, execution) => subProcessesDoneCheck(client, execution),
  [process.triggerCheck.SubProcessMatchCheck]: (client, execution, params) =>
    subProcessMatchCheck(client, execution, params),
  [process.triggerCheck.Time]: (_client, _execution, params) => timeTransitionCheck(params),
  [process.triggerCheck.OnEventCheck]: (_client, _execution, params, context) => eventCheck(params, context),
  [process.triggerCheck.RelationChangedCheck]: (_client, execution, params, context) =>
    relationChangedCheck(execution, params, context),
  [process.triggerCheck.ApproveRequestApproved]: (client, execution, params, context) =>
    approveRequestApproved(client, execution, params, context),
  [process.triggerCheck.ApproveRequestRejected]: (client, execution, params, context) =>
    approveRequestRejected(client, execution, params, context),
  [process.triggerCheck.ToDo]: (client, execution, params, context) =>
    todoTransitionCheck(client, execution, params, context)
}

function fillParams (params: Record<string, any>, execution: Execution): Record<string, any> {
  const res: Record<string, any> = {}
  for (const key in params) {
    const value = params[key]
    const context = parseContext(value)
    if (context === undefined) {
      res[key] = value
      continue
    }
    if (context.type === 'context') {
      res[key] = execution.context[context.id]
    }
  }
  return res
}

export async function pickTransition (
  client: Client,
  execution: Execution,
  transitions: Transition[],
  context: Record<string, any>
): Promise<Transition | undefined> {
  for (const transition of transitions) {
    const trigger = client.getModel().findObject<Trigger>(transition.trigger)
    if (trigger === undefined) continue
    if (trigger.checkFunction === undefined) return transition
    const handler = triggerHandlers[trigger.checkFunction]
    if (handler === undefined) continue
    const filled = fillParams(transition.triggerParams, execution)
    const res = await handler(client, execution, filled, context)
    if (res) return transition
  }
  return undefined
}

export function findAttributeForUserRequest (
  hierarchy: Hierarchy,
  input: SelectedUserRequest
): AnyAttribute | undefined {
  return hierarchy.findAttribute(input._class, input.key)
}

export function isUserRequest (value: unknown): value is SelectedUserRequest {
  const context = parseContext(value)
  return context?.type === 'userRequest'
}

export function parseUserRequest (value: unknown): SelectedUserRequest | undefined {
  const context = parseContext(value)
  return context?.type === 'userRequest' ? context : undefined
}
