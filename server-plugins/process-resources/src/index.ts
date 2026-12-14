//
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
//

import cardPlugin, { Card } from '@hcengineering/card'
import core, {
  ArrOf,
  Doc,
  DocumentQuery,
  DocumentUpdate,
  generateId,
  Mixin,
  Ref,
  RefTo,
  Relation,
  Space,
  Tx,
  TxCreateDoc,
  TxCUD,
  TxMixin,
  TxProcessor,
  TxRemoveDoc,
  TxUpdateDoc
} from '@hcengineering/core'
import process, {
  ApproveRequest,
  ContextId,
  Execution,
  ExecutionContext,
  ExecutionStatus,
  isUpdateTx,
  Method,
  parseContext,
  Process,
  ProcessContext,
  ProcessCustomEvent,
  ProcessToDo,
  SelectedExecutionContext,
  State,
  Step,
  Transition,
  Trigger
} from '@hcengineering/process'
import { QueueTopic, TriggerControl } from '@hcengineering/server-core'
import { ProcessMessage } from '@hcengineering/server-process'
import time from '@hcengineering/time'
import { ValidateGuestTx } from './guestValidator'
import {
  AddRelation,
  RemoveRelation,
  AddTag,
  RemoveTag,
  ApproveRequestApproved,
  ApproveRequestRejected,
  CancelSubProcess,
  CancelToDo,
  CheckSubProcessesDone,
  CheckSubProcessMatch,
  CheckTime,
  CheckToDoCancelled,
  CheckToDoDone,
  CreateAction,
  RequestAttachments,
  CreateCard,
  CreateNewVersion,
  CreateToDo,
  DisableVersionCreation,
  EnableVersionCreation,
  EventCheck,
  FieldChangedCheck,
  LockCard,
  LockField,
  LockSection,
  MakeVersionEffective,
  MatchCardCheck,
  RequiredFieldsFilledCheck,
  RequestApproval,
  RelationChangedCheck,
  RunSubProcess,
  SetContext,
  UpdateContext,
  UnlockCard,
  UnlockField,
  UnlockSection,
  UpdateCard
} from './functions'
import {
  ArrayAllTrue,
  ArrayAnyTrue,
  ArrayAverage,
  ArrayCountTrue,
  ArrayEarliest,
  ArrayLatest,
  ArrayMax,
  ArrayMin,
  ArrayProduct,
  ArraySum
} from './aggregate'
import { FieldChangedRollback, ToDoCancellRollback, ToDoCloseRollback } from './rollback'
import {
  Absolute,
  Add,
  AllMatchValue,
  All,
  Append,
  AppendMarkup,
  Ceil,
  CurrentDate,
  CurrentUser,
  Cut,
  DateDifference,
  DateFromNumber,
  DateFromString,
  DayFromDate,
  Divide,
  EmptyArray,
  EmptyValue,
  ExecutionInitiator,
  ExecutionStarted,
  Filter,
  FirstMatchValue,
  ArrayLength,
  RelationCount,
  RelationAggregate,
  FindObjects,
  FirstValue,
  FirstWorkingDayAfter,
  Floor,
  Insert,
  LastValue,
  LowerCase,
  MarkupFromString,
  StringFromIdentifier,
  Max,
  Min,
  Modulo,
  MonthFromDate,
  Multiply,
  NumberFromDate,
  NumberFromString,
  Offset,
  Power,
  Prepend,
  PrependMarkup,
  Random,
  Remove,
  RemoveFirst,
  RemoveLast,
  Replace,
  ReplaceAll,
  RoleContext,
  TableFromRelation,
  Round,
  Split,
  Sqrt,
  StringFromBoolean,
  StringFromDate,
  StringFromMarkup,
  StringFromNumber,
  Subtract,
  Trim,
  UpperCase,
  YearFromDate,
  StringFromEnum,
  EnumFromString
} from './transform'

import { EmitProcessEvent, FindProcessToDos, GetProcessToDo, PatchProcessToDo } from './workspaceApi'

export { EmitProcessEvent, FindProcessToDos, GetProcessToDo, PatchProcessToDo }

async function putEventToQueue (value: Omit<ProcessMessage, 'account'>, control: TriggerControl): Promise<void> {
  if (control.queue === undefined) return
  const producer = control.queue.getProducer<ProcessMessage>(control.ctx.newChild('queue', {}), QueueTopic.Process)

  try {
    await producer.send(control.ctx, control.workspace.uuid, [
      {
        ...value,
        account: control.txFactory.account
      }
    ])
  } catch (err) {
    control.ctx.error('Could not queue process event', { err, value })
    throw err
  }
}

export async function OnProcessToDoClose (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxUpdateDoc) continue
    const updateTx = tx as TxUpdateDoc<ProcessToDo>
    if (!control.hierarchy.isDerived(updateTx.objectClass, process.class.ProcessToDo)) continue
    if (updateTx.operations.doneOn == null || updateTx.operations.closedByExecution === true) continue
    let todo = (
      await control.findAll(control.ctx, process.class.ProcessToDo, { _id: updateTx.objectId }, { limit: 1 })
    )[0]
    if (todo === undefined) continue
    if (todo._class === process.class.ProcessToDo && todo.completionMode === 'all') {
      todo = { ...todo, results: [] }
    }
    // The input belongs to this completion only: it is passed with the event and removed from the task, so it
    // is neither applied again when the task is reopened nor readable in the shared todo space.
    const todoInput = updateTx.operations.input
    if (todo.input !== undefined) {
      todo = { ...todo }
      delete todo.input
      res.push(control.txFactory.createTxUpdateDoc(todo._class, todo.space, todo._id, { $unset: { input: true } }))
    }
    const cancelledToDos: ProcessToDo[] = []
    const approvalCompleted = todo._class === process.class.ApproveRequest && (todo as ApproveRequest).approved === true
    if (
      (todo._class === process.class.ProcessToDo || approvalCompleted) &&
      todo.group !== undefined &&
      todo.completionMode === 'any'
    ) {
      const pending = await control.findAll(control.ctx, todo._class, {
        execution: todo.execution,
        group: todo.group,
        doneOn: null
      })
      for (const other of pending) {
        if (other._id === todo._id) continue
        cancelledToDos.push(other)
        const removeTx = control.txFactory.createTxRemoveDoc(other._class, other.space, other._id)
        removeTx.space = core.space.DerivedTx
        res.push(removeTx)
      }
    }
    const events: Ref<Trigger>[] = [process.trigger.OnToDoClose]
    if (todo._class === process.class.ApproveRequest) {
      const request = todo as ApproveRequest
      if (request.approved === true) {
        events.push(process.trigger.OnApproveRequestApproved)
      } else if (request.approved === false) {
        events.push(process.trigger.OnApproveRequestRejected)
      }
    }
    await putEventToQueue(
      {
        event: events,
        execution: todo.execution,
        createdOn: tx.modifiedOn,
        _id: tx._id,
        context: {
          todo,
          cancelledToDos,
          ...(todoInput !== undefined ? { todoInput } : {})
        }
      },
      control
    )
    if (todo._class === process.class.ApproveRequest) {
      const request = todo as ApproveRequest
      if (request.approved === false) {
        // remove all other approve requests for this execution
        const toRemove = await control.findAll(control.ctx, process.class.ApproveRequest, {
          group: request.group,
          doneOn: null
        })
        for (const req of toRemove) {
          res.push(control.txFactory.createTxRemoveDoc(req._class, req.space, req._id))
        }
      }
    }
  }
  return res
}

export async function OnCustomEvent (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  for (const tx of txes) {
    if (tx._class !== core.class.TxCreateDoc) continue
    const createTx = tx as TxCreateDoc<ProcessCustomEvent>
    if (!control.hierarchy.isDerived(createTx.objectClass, process.class.ProcessCustomEvent)) continue
    const customEvent = TxProcessor.createDoc2Doc(createTx)
    const card = await control.findAll(control.ctx, cardPlugin.class.Card, { _id: customEvent.card }, { limit: 1 })
    if (card.length === 0) continue
    await putEventToQueue(
      {
        event: [process.trigger.OnEvent],
        execution: customEvent.execution,
        createdOn: tx.modifiedOn,
        card: customEvent.card,
        _id: tx._id,
        context: {
          eventType: customEvent.eventType,
          card
        }
      },
      control
    )
  }
  return []
}

export async function OnRelationChange (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  for (const tx of txes) {
    let relation: Relation | undefined
    let relationChange: 'added' | 'removed' | 'changed' | undefined

    if (tx._class === core.class.TxCreateDoc) {
      const createTx = tx as TxCreateDoc<Relation>
      if (!control.hierarchy.isDerived(createTx.objectClass, core.class.Relation)) continue
      relation = TxProcessor.createDoc2Doc(createTx)
      relationChange = 'added'
    } else if (tx._class === core.class.TxRemoveDoc) {
      const removeTx = tx as TxRemoveDoc<Relation>
      if (!control.hierarchy.isDerived(removeTx.objectClass, core.class.Relation)) continue
      relation = control.removedMap.get(removeTx.objectId) as Relation | undefined
      relationChange = 'removed'
    } else if (tx._class === core.class.TxUpdateDoc) {
      const updateTx = tx as TxUpdateDoc<Relation>
      if (!control.hierarchy.isDerived(updateTx.objectClass, core.class.Relation)) continue
      relation = (await control.findAll(control.ctx, core.class.Relation, { _id: updateTx.objectId }, { limit: 1 }))[0]
      relationChange = 'changed'
    } else {
      continue
    }

    if (relation === undefined || relationChange === undefined) continue

    const assoc = control.modelDb.findObject(relation.association)
    if (assoc === undefined) continue
    if (control.hierarchy.isDerived(assoc.classA, cardPlugin.class.Card)) {
      await putEventToQueue(
        {
          event: [process.trigger.WhenRelationChanges],
          card: relation.docA as Ref<Card>,
          createdOn: tx.modifiedOn,
          _id: `${tx._id}_${relation.docA}`,
          context: { relation, relationChange }
        },
        control
      )
    }
    if (control.hierarchy.isDerived(assoc.classB, cardPlugin.class.Card)) {
      await putEventToQueue(
        {
          event: [process.trigger.WhenRelationChanges],
          card: relation.docB as Ref<Card>,
          createdOn: tx.modifiedOn,
          _id: `${tx._id}_${relation.docB}`,
          context: { relation, relationChange }
        },
        control
      )
    }
  }
  return []
}

export async function OnExecutionCreate (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  for (const tx of txes) {
    if (tx._class !== core.class.TxCreateDoc) continue
    const createTx = tx as TxCreateDoc<Execution>
    if (!control.hierarchy.isDerived(createTx.objectClass, process.class.Execution)) continue
    const execution = TxProcessor.createDoc2Doc(createTx)
    const initTransition = control.modelDb.findAllSync(process.class.Transition, {
      process: execution.process,
      from: null
    })[0]
    if (initTransition === undefined) continue
    await putEventToQueue(
      {
        event: [initTransition.trigger],
        execution: execution._id,
        createdOn: tx.modifiedOn,
        _id: tx._id,
        context: {}
      },
      control
    )
  }
  return []
}

export async function OnProcessToDoRemove (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const removeTx = tx as TxRemoveDoc<ProcessToDo>
    if (!control.hierarchy.isDerived(removeTx.objectClass, process.class.ProcessToDo)) continue
    if (removeTx.space === core.space.DerivedTx) continue
    const removedTodo = control.removedMap.get(removeTx.objectId) as ProcessToDo
    if (removedTodo === undefined) continue
    await putEventToQueue(
      {
        event: [process.trigger.OnToDoRemove],
        execution: removedTodo.execution,
        createdOn: tx.modifiedOn,
        _id: tx._id,
        context: {
          todo: removedTodo
        }
      },
      control
    )
  }
  return []
}

export async function OnExecutionContinue (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  for (const tx of txes) {
    if (tx._class !== core.class.TxUpdateDoc) continue
    if (tx.space !== core.space.Tx) continue
    const updateTx = tx as TxUpdateDoc<Execution>
    if (!control.hierarchy.isDerived(updateTx.objectClass, process.class.Execution)) continue
    const execution = (
      await control.findAll(control.ctx, process.class.Execution, { _id: updateTx.objectId }, { limit: 1 })
    )[0]
    if (execution === undefined) continue
    const error = execution.error
    if (error == null) continue
    const transition = execution.error?.[0].transition
    if (transition === undefined) continue
    await putEventToQueue(
      {
        event: [process.trigger.OnExecutionContinue],
        execution: execution._id,
        createdOn: tx.modifiedOn,
        _id: tx._id,
        context: {}
      },
      control
    )
  }
  return []
}

export async function OnExecutionStatusChange (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxUpdateDoc) continue
    if (tx.space !== core.space.Tx) continue
    const updateTx = tx as TxUpdateDoc<Execution>
    if (!control.hierarchy.isDerived(updateTx.objectClass, process.class.Execution)) continue
    const status = updateTx.operations.status
    if (status === undefined) continue
    const executions = await control.findAll(
      control.ctx,
      process.class.Execution,
      { _id: updateTx.objectId, status },
      { limit: 1 }
    )
    if (executions.length === 0) continue

    if (status === ExecutionStatus.Active) {
      const closed = await control.findAll(control.ctx, process.class.ProcessToDo, {
        execution: updateTx.objectId,
        closedByExecution: true
      })
      for (const todo of closed) {
        res.push(
          control.txFactory.createTxUpdateDoc(todo._class, todo.space, todo._id, {
            doneOn: null,
            closedByExecution: false
          })
        )
      }
      continue
    }

    const todos = await control.findAll(control.ctx, process.class.ProcessToDo, {
      execution: updateTx.objectId,
      doneOn: null
    })
    if (todos.length === 0) continue

    const workslots =
      status === ExecutionStatus.Done
        ? await control.findAll(control.ctx, time.class.WorkSlot, {
            attachedTo: { $in: todos.map((todo) => todo._id) }
          })
        : []
    const todosWithWorkslots = new Set(workslots.map((workslot) => workslot.attachedTo))

    for (const todo of todos) {
      if (status === ExecutionStatus.Done && !todosWithWorkslots.has(todo._id)) {
        res.push(control.txFactory.createTxRemoveDoc(todo._class, todo.space, todo._id))
      } else {
        res.push(
          control.txFactory.createTxUpdateDoc(todo._class, todo.space, todo._id, {
            doneOn: tx.modifiedOn,
            closedByExecution: true
          })
        )
      }
    }
  }
  return res
}

export async function OnProcessRemove (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const removeTx = tx as TxRemoveDoc<Process>
    if (!control.hierarchy.isDerived(removeTx.objectClass, process.class.Process)) continue
    const transition = control.modelDb.findAllSync(process.class.Transition, { process: removeTx.objectId })
    for (const tr of transition) {
      res.push(control.txFactory.createTxRemoveDoc(tr._class, tr.space, tr._id))
    }
    const states = control.modelDb.findAllSync(process.class.State, { process: removeTx.objectId })
    for (const st of states) {
      res.push(control.txFactory.createTxRemoveDoc(st._class, st.space, st._id))
    }
  }
  return res
}

export async function OnStateRemove (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const removeTx = tx as TxRemoveDoc<State>
    if (!control.hierarchy.isDerived(removeTx.objectClass, process.class.State)) continue
    const transitions = control.modelDb.findAllSync(process.class.Transition, { to: removeTx.objectId })
    for (const tr of transitions) {
      res.push(control.txFactory.createTxRemoveDoc(tr._class, tr.space, tr._id))
    }
    const state = control.removedMap.get(removeTx.objectId) as State
    if (state === undefined) continue
    const _process = control.modelDb.findObject(state.process)
    if (_process === undefined) continue
    const syncTx = await syncContext(control, _process)
    if (syncTx !== undefined) {
      res.push(syncTx)
    }
  }
  return res
}

export async function OnExecutionRemove (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const cudTx = tx as TxRemoveDoc<Execution>
    if (!control.hierarchy.isDerived(cudTx.objectClass, process.class.Execution)) continue
    const todos = await control.findAll(control.ctx, process.class.ProcessToDo, {
      execution: cudTx.objectId,
      doneOn: null
    })
    for (const todo of todos) {
      res.push(control.txFactory.createTxRemoveDoc(todo._class, todo.space, todo._id))
    }
    const logs = await control.findAll(control.ctx, process.class.ExecutionLog, {
      execution: cudTx.objectId
    })
    for (const log of logs) {
      res.push(control.txFactory.createTxRemoveDoc(log._class, log.space, log._id))
    }
    const buttons = await control.findAll(control.ctx, process.class.EventButton, {
      execution: cudTx.objectId
    })
    for (const button of buttons) {
      res.push(control.txFactory.createTxRemoveDoc(button._class, button.space, button._id))
    }
  }
  return res
}

async function getVersionExecutionTxes (card: Card, control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  const cards = await control.findAll(control.ctx, cardPlugin.class.Card, { baseId: card.baseId })
  const ids = cards.map((p) => p._id).filter((p) => p !== card._id)
  const executions = await control.findAll(control.ctx, process.class.Execution, {
    card: { $in: ids },
    status: ExecutionStatus.Active
  })
  const alreadyStarted = new Set<Ref<Process>>()
  for (const execution of executions) {
    res.push(
      control.txFactory.createTxUpdateDoc(execution._class, execution.space, execution._id, {
        card: card._id
      })
    )
    alreadyStarted.add(execution.process)
  }
  const ancestors = control.hierarchy
    .getAncestors(card._class)
    .filter((p) => control.hierarchy.isDerived(p, cardPlugin.class.Card))

  const processes = control.modelDb.findAllSync(process.class.Process, {
    masterTag: { $in: ancestors },
    autoStart: true
  })
  for (const proc of processes) {
    if (alreadyStarted.has(proc._id)) continue
    const initTransition = control.modelDb.findAllSync(process.class.Transition, {
      process: proc._id,
      from: null,
      trigger: process.trigger.OnNewVersion
    })[0]
    if (initTransition === undefined) continue
    const tx = createExecution(control, proc._id, card._id, card.space)
    if (tx !== undefined) res.push(tx)
  }
  return res
}

async function getVersionStatusExecutionTxes (
  card: Card,
  trigger: Ref<Trigger>,
  control: TriggerControl
): Promise<Tx[]> {
  const res: Tx[] = []
  const executionQuery: DocumentQuery<Execution> = {
    card: card._id,
    status: ExecutionStatus.Active
  }
  const masterTags = control.hierarchy
    .getAncestors(card._class)
    .filter((ancestor) => control.hierarchy.isDerived(ancestor, cardPlugin.class.Card))

  if (trigger === process.trigger.OnVersionIneffective) {
    masterTags.push(...control.hierarchy.findAllMixins(card))
  } else {
    const versions = await control.findAll(control.ctx, cardPlugin.class.Card, { baseId: card.baseId ?? card._id })
    executionQuery.card = { $in: versions.map((version) => version._id) }
  }

  const executions = await control.findAll(control.ctx, process.class.Execution, executionQuery)
  const alreadyStarted = new Set(executions.map((execution) => execution.process))
  const processes = control.modelDb.findAllSync(process.class.Process, {
    masterTag: { $in: masterTags },
    autoStart: true
  })

  for (const proc of processes) {
    if (alreadyStarted.has(proc._id)) continue
    const initTransition = control.modelDb.findAllSync(process.class.Transition, {
      process: proc._id,
      from: null,
      trigger
    })[0]
    if (initTransition === undefined) continue
    const tx = createExecution(control, proc._id, card._id, card.space)
    if (tx !== undefined) res.push(tx)
  }
  return res
}

async function reassignToDos (card: Card, ops: DocumentUpdate<Card>, control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  const todos = await control.findAll(control.ctx, process.class.ProcessToDo, {
    attachedTo: card._id,
    doneOn: null,
    field: { $ne: null }
  } as any)
  const cache = new Map<Ref<Execution>, Execution>()
  const handledGroups = new Set<string>()
  for (const todo of todos as any[]) {
    if (todo.field === undefined || !TxProcessor.hasUpdate(ops, todo.field)) continue

    if (todo.group !== undefined) {
      const request = todo as ProcessToDo & { group: string }
      if (handledGroups.has(request.group)) continue
      handledGroups.add(request.group)

      const execution =
        cache.get(todo.execution) ??
        (await control.findAll(control.ctx, process.class.Execution, { _id: todo.execution }, { limit: 1 }))[0]
      if (execution === undefined) continue
      cache.set(todo.execution, execution)
      const _process = control.modelDb.findObject(execution.process)
      if (_process === undefined) continue
      const h = control.hierarchy

      const target = h.isMixin(_process.masterTag) ? h.asIf(card, _process.masterTag) : card
      if (target === undefined) continue
      const fieldValue = target[todo.field as keyof Card] as ProcessToDo['user'] | ProcessToDo['user'][] | undefined
      const newUsers = [...new Set(fieldValue == null ? [] : Array.isArray(fieldValue) ? fieldValue : [fieldValue])]
      if (newUsers.length === 0) {
        continue
      }
      const currentRequests = await control.findAll(control.ctx, request._class, {
        execution: request.execution,
        group: request.group
      })
      const currentUsers = currentRequests.map((r) => r.user)

      // Remove users not in new list
      for (const req of currentRequests) {
        if (req.doneOn === null && !newUsers.includes(req.user)) {
          res.push(control.txFactory.createTxRemoveDoc(req._class, req.space, req._id))
        }
      }

      // Add users not in current list
      for (const user of newUsers) {
        if (!currentUsers.includes(user)) {
          const id = generateId<ProcessToDo>()
          const { _id, modifiedBy, modifiedOn, ...data } = request
          res.push(
            control.txFactory.createTxCreateDoc(
              request._class,
              request.space,
              {
                ...data,
                user
              },
              id
            )
          )
        }
      }
    } else {
      const newUser = card[todo.field as keyof Card]
      if (newUser === todo.user) continue

      if (newUser != null) {
        res.push(control.txFactory.createTxRemoveDoc(todo._class, todo.space, todo._id))

        const id = generateId<ProcessToDo>()
        const { _id, modifiedBy, modifiedOn, ...data } = todo
        res.push(
          control.txFactory.createTxCreateDoc(
            todo._class,
            todo.space,
            {
              ...data,
              user: newUser
            },
            id
          )
        )
      }
    }
  }
  return res
}

export async function OnCardCreate (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxCreateDoc) continue
    const createTx = tx as TxCreateDoc<Card>
    if (!control.hierarchy.isDerived(createTx.objectClass, cardPlugin.class.Card)) continue
    const obj = TxProcessor.createDoc2Doc(createTx)

    if (obj.baseId !== obj._id) {
      const reassignTxes = await getVersionExecutionTxes(obj, control)
      res.push(...reassignTxes)
    } else {
      const newCardTxes = await getNewCardExecutionTxes(obj, control)
      res.push(...newCardTxes)
      if (obj.isEffective === true) {
        const effectiveVersionTxes = await getVersionStatusExecutionTxes(
          obj,
          process.trigger.OnVersionEffective,
          control
        )
        res.push(...effectiveVersionTxes)
      }
    }
  }
  return res
}

async function getNewCardExecutionTxes (card: Card, control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  const executions = await control.findAll(control.ctx, process.class.Execution, {
    card: card._id
  })

  const alreadyStarted = new Set(executions.map((e) => e.process))

  const ancestors = control.hierarchy
    .getAncestors(card._class)
    .filter((p) => control.hierarchy.isDerived(p, cardPlugin.class.Card))

  const processes = control.modelDb.findAllSync(process.class.Process, {
    masterTag: { $in: ancestors },
    autoStart: true
  })

  for (const proc of processes) {
    if (alreadyStarted.has(proc._id)) continue
    const initTransition = control.modelDb.findAllSync(process.class.Transition, {
      process: proc._id,
      from: null,
      trigger: process.trigger.OnExecutionStart
    })[0]
    if (initTransition === undefined) continue
    const tx = createExecution(control, proc._id, card._id, card.space)
    if (tx !== undefined) res.push(tx)
  }
  return res
}

async function getTagAddExecutionTxes (card: Card, mixin: Ref<Mixin<Card>>, control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  const executions = await control.findAll(control.ctx, process.class.Execution, {
    card: card._id,
    status: ExecutionStatus.Active
  })

  const alreadyStarted = new Set(executions.map((e) => e.process))

  const processes = control.modelDb.findAllSync(process.class.Process, { masterTag: mixin, autoStart: true })

  for (const proc of processes) {
    if (alreadyStarted.has(proc._id)) continue
    const initTransition = control.modelDb.findAllSync(process.class.Transition, {
      process: proc._id,
      from: null,
      trigger: process.trigger.OnExecutionStart
    })[0]
    if (initTransition === undefined) continue
    const tx = createExecution(control, proc._id, card._id, card.space)
    if (tx !== undefined) res.push(tx)
  }
  return res
}

export async function OnTransition (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (!control.hierarchy.isDerived(tx._class, core.class.TxCUD)) continue
    const cudTx = tx as TxCUD<Transition>
    if (!control.hierarchy.isDerived(cudTx.objectClass, process.class.Transition)) continue
    const transition =
      (control.removedMap.get(cudTx.objectId) as Transition) ?? control.modelDb.findObject(cudTx.objectId)
    if (transition === undefined) continue
    const _process = control.modelDb.findObject(transition.process)
    if (_process === undefined) continue
    const syncTx = await syncContext(control, _process)
    if (syncTx !== undefined) {
      res.push(syncTx)
    }
  }
  return res
}

export async function OnCardUpdate (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (!control.hierarchy.isDerived(tx._class, core.class.TxCUD)) continue
    if (tx._class !== core.class.TxUpdateDoc && tx._class !== core.class.TxMixin) continue
    const cudTx = tx as TxUpdateDoc<Card> | TxMixin<Card, Card>
    if (!control.hierarchy.isDerived(cudTx.objectClass, cardPlugin.class.Card)) continue
    const card = await control.findAll(control.ctx, cardPlugin.class.Card, { _id: cudTx.objectId }, { limit: 1 })
    if (card.length === 0) continue
    const ops = isUpdateTx(cudTx) ? cudTx.operations : cudTx.attributes
    await putEventToQueue(
      {
        event: [
          process.trigger.OnCardUpdate,
          process.trigger.WhenFieldChanges,
          process.trigger.WhenRequiredFieldsFilled
        ],
        card: cudTx.objectId,
        createdOn: tx.modifiedOn,
        _id: tx._id,
        context: {
          card: card[0],
          operations: ops ?? {}
        }
      },
      control
    )

    const isEffective = isUpdateTx(cudTx) ? cudTx.operations.isEffective : undefined
    if (typeof isEffective === 'boolean') {
      const versionTrigger = isEffective ? process.trigger.OnVersionEffective : process.trigger.OnVersionIneffective
      await putEventToQueue(
        {
          event: [versionTrigger],
          card: card[0]._id,
          createdOn: tx.modifiedOn,
          _id: `${tx._id}_${versionTrigger}`,
          context: {
            card: card[0],
            version: card[0],
            operations: ops
          }
        },
        control
      )
      res.push(...(await getVersionStatusExecutionTxes(card[0], versionTrigger, control)))
    }
    const reassignTxes = await reassignToDos(card[0], ops ?? {}, control)
    res.push(...reassignTxes)

    if (tx._class === core.class.TxMixin) {
      const mixinTx = tx as TxMixin<Card, Card>
      if (Object.keys(mixinTx.attributes).length === 0) {
        const mixinTxes = await getTagAddExecutionTxes(card[0], mixinTx.mixin, control)
        res.push(...mixinTxes)
      }
    }
  }
  return res
}

export async function OnCardRemove (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const res: Tx[] = []
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const removeTx = tx as TxRemoveDoc<Card>
    if (!control.hierarchy.isDerived(removeTx.objectClass, cardPlugin.class.Card)) continue

    const executions = await control.findAll(control.ctx, process.class.Execution, { card: removeTx.objectId })
    for (const execution of executions) {
      res.push(control.txFactory.createTxRemoveDoc(execution._class, execution.space, execution._id))
    }

    const logs = await control.findAll(control.ctx, process.class.ExecutionLog, { card: removeTx.objectId })
    for (const log of logs) {
      res.push(control.txFactory.createTxRemoveDoc(log._class, log.space, log._id))
    }

    const buttons = await control.findAll(control.ctx, process.class.EventButton, { card: removeTx.objectId })
    for (const button of buttons) {
      res.push(control.txFactory.createTxRemoveDoc(button._class, button.space, button._id))
    }
  }
  return res
}

function getName (current: ProcessContext | undefined, method: Method<Doc>, action: Step<Doc>): string {
  const nameField = method.createdContext?.nameField
  if (nameField !== undefined) {
    const name = action.params[nameField]
    if (name !== undefined && typeof name === 'string' && name !== '' && parseContext(name) === undefined) return name
  }
  return current?.name ?? ''
}

async function syncContext (control: TriggerControl, _process: Process): Promise<Tx | undefined> {
  const transitions = control.modelDb.findAllSync(process.class.Transition, { process: _process._id })
  const exists = new Set<ContextId>()
  let changed = false
  let index = 1
  for (const transition of transitions) {
    for (const action of transition.actions) {
      if (action.context != null) {
        exists.add(action.context._id)
        const method = control.modelDb.findObject(action.methodId)
        const current = _process.context[action.context._id]
        if (method?.createdContext != null) {
          changed = true
          const ctx: SelectedExecutionContext = {
            type: 'context',
            id: action.context._id,
            key: ''
          }
          _process.context[action.context._id] = {
            name: getName(current, method, action),
            _class: action.context._class ?? method.createdContext._class,
            action: action._id,
            index: index++,
            producer: transition._id,
            value: ctx
          }
        }
      }
      if (action.results != null) {
        for (const result of action.results) {
          exists.add(result._id)
          changed = true
          const ctx: SelectedExecutionContext = {
            type: 'context',
            id: result._id,
            key: ''
          }
          const parentType = result.type._class === core.class.ArrOf ? (result.type as ArrOf<Doc>).of : result.type
          const _class = parentType._class === core.class.RefTo ? (parentType as RefTo<Doc>).to : parentType._class
          _process.context[result._id] = {
            name: result.name,
            isResult: true,
            type: result.type,
            action: action._id,
            _class,
            index: index++,
            producer: transition._id,
            value: ctx
          }
        }
      }
    }
  }
  const newContext: Record<ContextId, ProcessContext> = {}
  for (const key of Object.keys(_process.context) as ContextId[]) {
    if (exists.has(key)) {
      newContext[key] = _process.context[key]
      continue
    }
    changed = true
  }
  if (changed) {
    return control.txFactory.createTxUpdateDoc(_process._class, _process.space, _process._id, {
      context: newContext
    })
  }
}

export * from './utils'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export default async () => ({
  func: {
    CreateAction,
    RequestAttachments,
    RunSubProcess,
    SetContext,
    UpdateContext,
    CancelSubProcess,
    CreateToDo,
    UpdateCard,
    MakeVersionEffective,
    CreateNewVersion,
    DisableVersionCreation,
    EnableVersionCreation,
    CreateCard,
    AddRelation,
    RemoveRelation,
    AddTag,
    RemoveTag,
    CheckToDoDone,
    CheckToDoCancelled,
    FieldChangedCheck,
    MatchCardCheck,
    RequiredFieldsFilledCheck,
    RelationChangedCheck,
    CheckSubProcessesDone,
    CheckSubProcessMatch,
    CheckTime,
    EventCheck,
    RequestApproval,
    ApproveRequestApproved,
    ApproveRequestRejected,
    CancelToDo,
    ValidateGuestTx,
    LockCard,
    LockSection,
    UnlockCard,
    UnlockSection,
    LockField,
    UnlockField
  },
  transform: {
    ArraySum,
    ArrayProduct,
    ArrayMin,
    ArrayMax,
    ArrayAverage,
    ArrayEarliest,
    ArrayLatest,
    ArrayAllTrue,
    ArrayAnyTrue,
    ArrayCountTrue,
    CurrentDate,
    CurrentUser,
    ArrayLength,
    RelationCount,
    RelationAggregate,
    FindObjects,
    FirstValue,
    LastValue,
    Random,
    All,
    UpperCase,
    LowerCase,
    Trim,
    Prepend,
    Append,
    PrependMarkup,
    AppendMarkup,
    Replace,
    ReplaceAll,
    Split,
    Cut,
    Add,
    Subtract,
    Multiply,
    Divide,
    Modulo,
    Power,
    Sqrt,
    Round,
    Absolute,
    Ceil,
    Floor,
    Offset,
    FirstWorkingDayAfter,
    RoleContext,
    TableFromRelation,
    Insert,
    Remove,
    RemoveFirst,
    RemoveLast,
    EmptyArray,
    EmptyValue,
    ExecutionInitiator,
    ExecutionStarted,
    AllMatchValue,
    FirstMatchValue,
    Filter,
    StringFromNumber,
    StringFromDate,
    StringFromBoolean,
    NumberFromDate,
    DateFromNumber,
    NumberFromString,
    DateFromString,
    YearFromDate,
    MonthFromDate,
    DayFromDate,
    DateDifference,
    Min,
    Max,
    StringFromMarkup,
    MarkupFromString,
    StringFromIdentifier,
    StringFromEnum,
    EnumFromString
  },
  rollbacks: {
    ToDoCloseRollback,
    ToDoCancellRollback,
    FieldChangedRollback
  },
  workspaceApi: {
    EmitProcessEvent,
    FindProcessToDos,
    GetProcessToDo,
    PatchProcessToDo
  },
  trigger: {
    OnProcessRemove,
    OnStateRemove,
    OnTransition,
    OnCardUpdate,
    OnExecutionCreate,
    OnProcessToDoClose,
    OnProcessToDoRemove,
    OnExecutionContinue,
    OnExecutionStatusChange,
    OnCustomEvent,
    OnExecutionRemove,
    OnCardCreate,
    OnCardRemove,
    OnRelationChange
  }
})

function createExecution (
  control: TriggerControl,
  proc: Ref<Process>,
  card: Ref<Card>,
  space: Ref<Space>
): TxCreateDoc<Execution> | undefined {
  const initTransition = control.modelDb.findAllSync(process.class.Transition, {
    process: proc,
    from: null
  })[0]
  if (initTransition === undefined) return
  const execId = generateId<Execution>()
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  const context = {} as ExecutionContext
  const tx = control.txFactory.createTxCreateDoc<Execution>(
    process.class.Execution,
    space,
    {
      process: proc,
      currentState: null as any,
      card,
      rollback: [],
      context,
      status: ExecutionStatus.Active
    },
    execId
  )

  return tx
}
