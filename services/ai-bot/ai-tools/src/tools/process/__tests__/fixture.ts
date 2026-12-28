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

import { type PlatformContext } from '@hcengineering/ai-core'
import card, { type Card, type MasterTag } from '@hcengineering/card'
import contact, { type Employee } from '@hcengineering/contact'
import core, {
  AccountRole,
  type AccountUuid,
  type AnyAttribute,
  type Class,
  ClassifierKind,
  type Data,
  type Doc,
  type DocumentQuery,
  type DocumentUpdate,
  type Enum,
  type EnumOf,
  type FindResult,
  generateId,
  type PersonId,
  type Ref,
  type RefTo,
  SortingOrder,
  type Space
} from '@hcengineering/core'
import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'
import process, {
  type ApproveRequest,
  type EventButton,
  type Execution,
  ExecutionStatus,
  type ExecutionContext,
  type Process,
  type ProcessToDo,
  type State,
  type Transition,
  type Trigger
} from '@hcengineering/process'
import view from '@hcengineering/view'

export const ids = {
  account: 'account-uuid' as unknown as AccountUuid,
  employee: 'employee-id' as Ref<Employee>,
  masterTag: 'master-tag' as Ref<MasterTag>,
  otherMasterTag: 'other-master-tag' as Ref<MasterTag>,
  card: 'card-id' as Ref<Card>,
  space: 'card-space' as Ref<Space>,
  process: 'process-id' as Ref<Process>,
  state1: 'state-1' as Ref<State>,
  state2: 'state-2' as Ref<State>,
  execution: 'execution-id' as Ref<Execution>,
  execution2: 'execution-2' as Ref<Execution>,
  todo: 'todo-id' as Ref<ProcessToDo>,
  approval: 'approval-id' as Ref<ApproveRequest>,
  event: 'event-id' as Ref<EventButton>,
  eventAttach: 'event-attach-id' as Ref<EventButton>,
  eventSkip: 'event-skip-id' as Ref<EventButton>,
  transitionToDo: 'transition-todo' as Ref<Transition>,
  transitionApproved: 'transition-approved' as Ref<Transition>,
  transitionRejected: 'transition-rejected' as Ref<Transition>,
  transitionEvent: 'transition-event' as Ref<Transition>,
  childProcess: 'child-process' as Ref<Process>,
  childState: 'child-state' as Ref<State>,
  childTransition: 'child-transition' as Ref<Transition>
}

const user: PersonId = 'social-user' as PersonId

export interface BatchOperation {
  type: 'update' | 'updateDoc' | 'createDoc'
  clazz?: Ref<Class<Doc>>
  doc?: Doc
  update?: DocumentUpdate<Doc>
  space?: Ref<Space>
  data?: Record<string, unknown>
  id?: Ref<Doc>
}

export interface ProcessFixture {
  context: PlatformContext
  client: {
    findOne: jest.Mock
    findAll: jest.Mock
    apply: jest.Mock
    user: PersonId
    docs: Doc[]
  }
  model: {
    findObject: jest.Mock
    getObject: jest.Mock
    findAllSync: jest.Mock
  }
  modelDocs: Map<string, Doc>
  attrs: Map<string, AnyAttribute[]>
  classes: Map<string, Class<Doc>>
  mixins: Set<string>
  docs: Doc[]
  batchCount: number
  commitResult: boolean
  commitThrows: boolean
  onCommit?: (operations: BatchOperation[]) => void
  addDoc: (doc: Doc) => void
  addModelDoc: (doc: Doc) => void
  addAttribute: (owner: Ref<Class<Doc>>, attribute: Partial<AnyAttribute> & { name: string }) => AnyAttribute
  addClass: (
    id: Ref<Class<Doc>>,
    label: string,
    options?: {
      mixin?: boolean
      extendsId?: Ref<Class<Doc>>
      masterTag?: boolean
      baseType?: boolean
      removed?: boolean
    }
  ) => void
  addTrigger: (trigger: Trigger) => void
  addTransition: (transition: Transition) => void
  addEnum: (enumId: Ref<Enum>, values: string[]) => void
}

function makeBaseDoc (
  id: string,
  clazz: Ref<Class<Doc>>,
  space: Ref<Space>,
  data: Data<Doc> | Record<string, unknown> = {}
): Doc {
  const doc = {
    _id: id,
    _class: clazz,
    space,
    modifiedOn: 1,
    modifiedBy: user,
    ...data
  }
  return doc as unknown as Doc
}

function matchesQuery (doc: Doc, query: Record<string, unknown>): boolean {
  for (const [key, condition] of Object.entries(query)) {
    const value = (doc as unknown as Record<string, unknown>)[key]
    if (condition !== null && typeof condition === 'object' && !Array.isArray(condition)) {
      const ops = condition as Record<string, unknown>
      if ('$in' in ops && !(ops.$in as unknown[]).includes(value)) return false
      if ('$nin' in ops && (ops.$nin as unknown[]).includes(value)) return false
      if ('$ne' in ops) {
        if (ops.$ne === null ? value != null : value === ops.$ne) return false
      }
      if ('$exists' in ops) {
        if (ops.$exists === true ? value === undefined : value !== undefined) return false
      }
      const operatorKeys = Object.keys(ops).filter((op) => op.startsWith('$'))
      if (operatorKeys.length === 0 && JSON.stringify(value) !== JSON.stringify(condition)) return false
    } else if (condition === null) {
      if (value != null) return false
    } else if (value !== condition) {
      return false
    }
  }
  return true
}

export function createProcessFixture (options: { role?: AccountRole } = {}): ProcessFixture {
  const docs: Doc[] = []
  const modelDocs = new Map<string, Doc>()
  const attrs = new Map<string, AnyAttribute[]>()
  const classes = new Map<string, Class<Doc>>()
  const mixins = new Set<string>()
  const noEditor = new Set<string>()
  const hierarchyParents = new Map<string, string[]>()
  const fixturePartial: Partial<ProcessFixture> = {
    batchCount: 0,
    commitResult: true,
    commitThrows: false
  }
  const fixture = fixturePartial as ProcessFixture

  const isDerived = (value: string, base: string): boolean => {
    if (value === base) return true
    const parents = hierarchyParents.get(value) ?? []
    return parents.some((parent) => isDerived(parent, base))
  }

  const addClass = (
    id: Ref<Class<Doc>>,
    label: string,
    classOptions: {
      mixin?: boolean
      extendsId?: Ref<Class<Doc>>
      masterTag?: boolean
      baseType?: boolean
      removed?: boolean
    } = {}
  ): void => {
    if (classOptions.mixin === true) mixins.add(id)
    if (classOptions.extendsId !== undefined) {
      const list = hierarchyParents.get(id) ?? []
      list.push(classOptions.extendsId)
      hierarchyParents.set(id, list)
    } else if (id === ids.masterTag || id === ids.otherMasterTag) {
      hierarchyParents.set(id, [card.class.Card])
    }
    if (!classes.has(id)) {
      const parentClass = classOptions.extendsId === undefined ? undefined : classes.get(classOptions.extendsId)
      const isMasterTagClass =
        classOptions.masterTag === true ||
        parentClass?._class === card.class.MasterTag ||
        id === ids.masterTag ||
        id === ids.otherMasterTag
      const classData: Partial<MasterTag> = {
        _id: id,
        _class: isMasterTagClass ? card.class.MasterTag : core.class.Class,
        space: core.space.Model,
        modifiedOn: 1,
        modifiedBy: core.account.System,
        label: label as IntlString,
        kind: classOptions.mixin === true ? ClassifierKind.MIXIN : ClassifierKind.CLASS,
        ...(isMasterTagClass
          ? {
              baseType: classOptions.baseType ?? false,
              ...(classOptions.removed === true ? { removed: true } : {})
            }
          : {})
      }
      classes.set(id, classData as Class<Doc>)
    }
  }

  const hasMixin = (doc: Doc, mixin: Ref<Class<Doc>>): boolean => {
    if (doc._class === mixin) return true
    const value = (doc as unknown as Record<string, unknown>)[mixin]
    return value !== undefined && value !== null
  }

  const isMixin = (id: string): boolean => mixins.has(id)

  const getAttributes = (classId: Ref<Class<Doc>>): Map<string, AnyAttribute> => {
    const list = attrs.get(classId) ?? []
    return new Map(list.map((attribute) => [attribute.name, attribute]))
  }

  const findAttribute = (classId: Ref<Class<Doc>>, key: string): AnyAttribute | undefined => {
    const direct = attrs.get(classId)?.find((attribute) => attribute.name === key)
    if (direct !== undefined) return direct
    const parents = hierarchyParents.get(classId) ?? []
    for (const parent of parents) {
      const found = findAttribute(parent as Ref<Class<Doc>>, key)
      if (found !== undefined) return found
    }
    return undefined
  }

  const hierarchy = {
    isDerived,
    isMixin,
    getBaseClass: (classId: Ref<Class<Doc>>): Ref<Class<Doc>> => classId,
    hasMixin,
    as: (doc: Doc, mixin: Ref<Class<Doc>>): Doc | undefined => {
      if (doc._class === mixin) return doc
      const value = (doc as unknown as Record<string, unknown>)[mixin]
      return value !== undefined && value !== null
        ? ((doc as unknown as Record<string, Record<string, unknown>>)[mixin] as unknown as Doc)
        : doc
    },
    getAllAttributes: (classId: Ref<Class<Doc>>): Map<string, AnyAttribute> => getAttributes(classId),
    getOwnAttributes: (classId: Ref<Class<Doc>>): Map<string, AnyAttribute> => getAttributes(classId),
    findAttribute,
    getClass: (classId: Ref<Class<Doc>>): Class<Doc> => {
      const clazz = classes.get(classId)
      if (clazz === undefined) throw new Error(`Class ${classId} not found`)
      return clazz
    },
    findClass: (classId: Ref<Class<Doc>>): Class<Doc> | undefined => classes.get(classId),
    getDescendants: (root: Ref<Class<Doc>>): Array<Ref<Class<Doc>>> => {
      const result = [root]
      for (const id of classes.keys()) {
        if (id !== root && isDerived(id, root)) result.push(id as Ref<Class<Doc>>)
      }
      return result
    },
    classHierarchyMixin: (classId: Ref<Class<Doc>>, mixin: unknown): unknown => {
      if (classId === core.mixin.VersionableClass || noEditor.has(classId)) return undefined
      if (
        mixin === view.mixin.AttributeEditor ||
        mixin === view.mixin.ArrayEditor ||
        mixin === view.mixin.CollectionEditor
      ) {
        return { inlineEditor: 'editor' }
      }
      return undefined
    }
  }

  const isClientDocOfClass = (doc: Doc, clazz: Ref<Class<Doc>>): boolean => {
    if (doc._class === clazz) return true
    if (isMixin(clazz)) return hasMixin(doc, clazz)
    return isDerived(doc._class, clazz)
  }

  const findDocs = (clazz: Ref<Class<Doc>>, query: DocumentQuery<Doc> = {}): Doc[] => {
    return docs.filter((doc) => isClientDocOfClass(doc, clazz) && matchesQuery(doc, query as Record<string, unknown>))
  }

  const applyBatch = (operations: BatchOperation[]): void => {
    for (const operation of operations) {
      if (operation.type === 'createDoc' && operation.clazz !== undefined && operation.space !== undefined) {
        const id = operation.id ?? generateId<Doc>()
        docs.push(makeBaseDoc(id, operation.clazz, operation.space, operation.data ?? {}))
      } else if ((operation.type === 'update' || operation.type === 'updateDoc') && operation.doc !== undefined) {
        const target = docs.find((doc) => doc._id === operation.doc?._id) ?? operation.doc
        const updated: Record<string, unknown> = { ...target }
        const update = (operation.update ?? {}) as Record<string, unknown>
        for (const [key, value] of Object.entries(update)) {
          if (key === '$unset' && value !== null && typeof value === 'object') {
            for (const [unsetKey, flag] of Object.entries(value as Record<string, unknown>)) {
              if (flag === true) Reflect.deleteProperty(updated, unsetKey)
            }
          } else if (!key.startsWith('$') && value !== undefined) {
            updated[key] = value
          }
        }
        updated.modifiedOn = ((updated.modifiedOn as number | undefined) ?? 0) + 1
        const index = docs.findIndex((doc) => doc._id === target._id)
        if (index !== -1) docs[index] = updated as unknown as Doc
      }
    }
  }

  const makeBatch = (): Record<string, unknown> => {
    const operations: BatchOperation[] = []
    const batch: Record<string, unknown> = {}
    batch.match = jest.fn(() => batch)
    batch.notMatch = jest.fn(() => batch)
    batch.update = jest.fn(async (doc: Doc, update: DocumentUpdate<Doc>) => {
      operations.push({ type: 'update', doc, update })
      return {}
    })
    batch.updateDoc = jest.fn(
      async (clazz: Ref<Class<Doc>>, space: Ref<Space>, id: Ref<Doc>, update: DocumentUpdate<Doc>) => {
        operations.push({
          type: 'updateDoc',
          clazz,
          doc: makeBaseDoc(id, clazz, space),
          update
        })
        return {}
      }
    )
    batch.createDoc = jest.fn(
      async (clazz: Ref<Class<Doc>>, space: Ref<Space>, data: Record<string, unknown>, id?: Ref<Doc>) => {
        operations.push({ type: 'createDoc', clazz, space, data, id })
        return id ?? generateId()
      }
    )
    batch.commit = jest.fn(async () => {
      fixture.batchCount++
      if (fixture.commitThrows) throw new Error('Commit outcome unknown')
      const ok = fixture.commitResult
      if (ok) {
        applyBatch(operations)
        fixture.onCommit?.(operations)
      }
      return { result: ok, time: 0, serverTime: 0 }
    })
    return batch
  }

  const client = {
    user,
    docs,
    findOne: jest.fn(async (clazz: Ref<Class<Doc>>, query: DocumentQuery<Doc>) => findDocs(clazz, query)[0]),
    findAll: jest.fn(async (clazz: Ref<Class<Doc>>, query: DocumentQuery<Doc>) => {
      const rows = findDocs(clazz, query)
      const result: FindResult<Doc> = Object.assign([...rows], { total: rows.length })
      return result
    }),
    apply: jest.fn(() => makeBatch()),
    getModel: () => model,
    getHierarchy: () => hierarchy
  }

  const model = {
    findObject: jest.fn((id: string) => modelDocs.get(id)),
    getObject: jest.fn((id: string) => {
      const doc = modelDocs.get(id)
      if (doc === undefined) throw new Error(`Model doc ${id} not found`)
      return doc
    }),
    findAllSync: jest.fn(
      (clazz: Ref<Class<Doc>>, query: DocumentQuery<Doc> = {}, findOptions?: { sort?: { rank?: SortingOrder } }) => {
        const result = Array.from(modelDocs.values()).filter(
          (doc) => isClientDocOfClass(doc, clazz) && matchesQuery(doc, query as Record<string, unknown>)
        )
        if (findOptions?.sort?.rank !== undefined) {
          result.sort((a, b) => {
            const left = (a as unknown as { rank?: string }).rank ?? ''
            const right = (b as unknown as { rank?: string }).rank ?? ''
            const order = left.localeCompare(right)
            return findOptions.sort?.rank === SortingOrder.Descending ? -order : order
          })
        }
        return result
      }
    )
  }

  addClass(card.class.Card, 'Card')
  addClass(ids.masterTag, 'Review')
  addClass(ids.otherMasterTag, 'Other')
  addClass(contact.mixin.Employee, 'Employee', { mixin: true })
  addClass(contact.class.Person, 'Person')
  addClass(process.class.Process, 'Process')
  addClass(process.class.Execution, 'Execution')
  addClass(process.class.ProcessToDo, 'Process task')
  addClass(process.class.ApproveRequest, 'Approve request', { extendsId: process.class.ProcessToDo })
  addClass(process.class.EventButton, 'Event button')
  addClass(core.class.Enum, 'Enum')

  addClass(core.class.TypeString, 'String')
  addClass(core.class.TypeNumber, 'Number')
  addClass(core.class.TypeBoolean, 'Boolean')
  addClass(core.class.TypeDate, 'Date')
  addClass(core.class.TypeMarkup, 'Markup')
  addClass(core.class.TypeIdentifier, 'Identifier')
  addClass(core.class.RefTo, 'Reference')
  addClass(core.class.EnumOf, 'Select')
  addClass(core.class.ArrOf, 'Array')
  addClass(core.class.TypeCollaborativeDoc, 'Collaborative')

  fixture.addDoc = (doc: Doc): void => {
    docs.push(doc)
  }
  fixture.addModelDoc = (doc: Doc): void => {
    modelDocs.set(doc._id, doc)
    if (doc._class === core.class.Class) classes.set(doc._id, doc as Class<Doc>)
  }
  fixture.addAttribute = (owner, attribute): AnyAttribute => {
    const id = generateId<AnyAttribute>()
    const valuePartial: Partial<AnyAttribute> = {
      _id: id,
      _class: core.class.Attribute,
      space: core.space.Model,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      attributeOf: owner,
      ...attribute
    }
    const value = valuePartial as AnyAttribute
    const list = attrs.get(owner) ?? []
    list.push(value)
    attrs.set(owner, list)
    return value
  }
  fixture.addClass = addClass
  fixture.addTrigger = (trigger) => {
    modelDocs.set(trigger._id, trigger)
  }
  fixture.addTransition = (transition) => {
    modelDocs.set(transition._id, transition)
  }
  fixture.addEnum = (enumId, values) => {
    const enumDoc = {
      ...makeBaseDoc(enumId, core.class.Enum, core.space.Model),
      enumValues: values
    } as unknown as Enum
    modelDocs.set(enumId, enumDoc)
  }
  fixture.modelDocs = modelDocs
  fixture.attrs = attrs
  fixture.classes = classes
  fixture.mixins = mixins
  fixture.docs = docs
  fixture.client = client
  fixture.model = model

  const employee: Partial<Employee> = {
    _id: ids.employee,
    _class: contact.mixin.Employee,
    space: ids.space,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    personUuid: ids.account,
    name: 'Test User',
    active: true,
    role: 'USER'
  }
  docs.push(employee as Employee)

  const cardDoc: Partial<Card> = {
    _id: ids.card,
    _class: ids.masterTag,
    space: ids.space,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    title: 'Review card',
    content: 'content' as any,
    blobs: {},
    parentInfo: [],
    rank: '0'
  }
  docs.push(cardDoc as Card)

  const processDef: Partial<Process> = {
    _id: ids.process,
    _class: process.class.Process,
    space: core.space.Model,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    name: 'Review process',
    description: '',
    masterTag: ids.masterTag,
    rank: '0',
    context: {}
  }
  modelDocs.set(ids.process, processDef as Process)

  const state1: Partial<State> = {
    _id: ids.state1,
    _class: process.class.State,
    space: core.space.Model,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    process: ids.process,
    title: 'In review',
    rank: '0'
  }
  const state2: Partial<State> = {
    ...state1,
    _id: ids.state2,
    title: 'Done',
    rank: '1'
  }
  modelDocs.set(ids.state1, state1 as State)
  modelDocs.set(ids.state2, state2 as State)

  const makeTrigger = (id: Ref<Trigger>, data: Partial<Trigger>): Trigger => {
    const trigger = {
      _id: id,
      _class: process.class.Trigger,
      space: core.space.Model,
      modifiedOn: 1,
      modifiedBy: core.account.System,
      label: id as unknown as IntlString,
      icon: 'icon',
      requiredParams: [],
      init: false,
      ...data
    } as unknown as Trigger
    modelDocs.set(trigger._id, trigger)
    return trigger
  }
  makeTrigger(process.trigger.OnToDoClose, {
    checkFunction: process.triggerCheck.ToDo,
    auto: true
  })
  makeTrigger(process.trigger.OnApproveRequestApproved, {
    checkFunction: process.triggerCheck.ApproveRequestApproved,
    auto: true
  })
  makeTrigger(process.trigger.OnApproveRequestRejected, {
    checkFunction: process.triggerCheck.ApproveRequestRejected,
    auto: true
  })
  makeTrigger(process.trigger.OnEvent, {
    checkFunction: process.triggerCheck.OnEventCheck,
    auto: false
  })
  makeTrigger(process.trigger.OnExecutionStart, { init: true })
  makeTrigger(process.trigger.OnCardUpdate, {
    checkFunction: process.triggerCheck.MatchCheck,
    auto: true
  })
  makeTrigger(process.trigger.WhenFieldChanges, {
    checkFunction: process.triggerCheck.FieldChangedCheck,
    auto: false
  })
  makeTrigger(process.trigger.WhenRequiredFieldsFilled, {
    checkFunction: process.triggerCheck.RequiredFieldsFilledCheck,
    auto: true
  })
  makeTrigger(process.trigger.OnTime, {
    checkFunction: process.triggerCheck.Time,
    auto: true
  })
  makeTrigger(process.trigger.OnSubProcessesDone, {
    checkFunction: process.triggerCheck.SubProcessesDoneCheck,
    auto: true
  })
  makeTrigger(process.trigger.OnSubProcessMatch, {
    checkFunction: process.triggerCheck.SubProcessMatchCheck,
    auto: true
  })

  const contextValues: Record<string, unknown> = {
    ctx: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), with: jest.fn() },
    token: { account: ids.account, workspace: 'workspace-id' },
    rawToken: 'raw-token',
    workspace: 'workspace-id',
    role: options.role ?? AccountRole.User,
    client,
    hierarchy,
    model,
    storage: undefined,
    collaborator: undefined
  }
  const context = contextValues as unknown as PlatformContext
  fixture.context = context
  return fixture
}

export function makeExecution (data: Partial<Execution>): Execution {
  const emptyContext: Partial<ExecutionContext> = {}
  const value: Partial<Execution> = {
    _id: ids.execution,
    _class: process.class.Execution,
    space: ids.space,
    modifiedOn: 1,
    modifiedBy: user,
    process: ids.process,
    currentState: ids.state1,
    card: ids.card,
    rollback: [],
    context: emptyContext as ExecutionContext,
    status: ExecutionStatus.Active,
    ...data
  }
  return value as Execution
}

export function makeToDo (data: Partial<ProcessToDo>): ProcessToDo {
  const value: Partial<ProcessToDo> = {
    _id: ids.todo,
    _class: process.class.ProcessToDo,
    space: 'time:space:ToDos' as Ref<Space>,
    modifiedOn: 1,
    modifiedBy: user,
    attachedTo: ids.card,
    attachedToClass: ids.masterTag,
    collection: 'todos',
    workslots: 0,
    title: 'Review task',
    description: '',
    priority: 0,
    visibility: 'public',
    doneOn: null,
    user: ids.employee,
    rank: '',
    execution: ids.execution,
    withRollback: false,
    completionMode: 'any',
    ...data
  }
  return value as ProcessToDo
}

export function makeApproval (data: Partial<ApproveRequest>): ApproveRequest {
  const value: Partial<ApproveRequest> = {
    ...makeToDo({}),
    _id: ids.approval,
    _class: process.class.ApproveRequest,
    title: 'Approve request',
    group: 'approval-group',
    card: ids.card,
    ...data
  }
  return value as ApproveRequest
}

export function makeEventButton (data: Partial<EventButton>): EventButton {
  const value: Partial<EventButton> = {
    _id: ids.event,
    _class: process.class.EventButton,
    space: ids.space,
    modifiedOn: 1,
    modifiedBy: user,
    title: 'Confirm',
    description: '',
    eventType: 'review-confirmed',
    execution: ids.execution,
    card: ids.card,
    ...data
  }
  return value as EventButton
}

export function makeTransition (data: Partial<Transition>): Transition {
  const value: Partial<Transition> = {
    _id: ids.transitionToDo,
    _class: process.class.Transition,
    space: core.space.Model,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    process: ids.process,
    from: ids.state1,
    to: ids.state2,
    actions: [],
    trigger: process.trigger.OnToDoClose,
    triggerParams: { _id: ids.todo },
    rank: '0',
    ...data
  }
  return value as Transition
}

export function stringType (): AnyAttribute['type'] {
  return { _class: core.class.TypeString, label: core.string.String }
}

export function enumType (of: Ref<Enum>): AnyAttribute['type'] {
  const type: EnumOf = { _class: core.class.EnumOf, label: getEmbeddedLabel('Select'), of }
  return type
}

export function referenceType (to: Ref<Class<Doc>>): AnyAttribute['type'] {
  const type: RefTo<Doc> = { _class: core.class.RefTo, label: getEmbeddedLabel('Reference'), to }
  return type
}

export { core, process, AccountRole }
