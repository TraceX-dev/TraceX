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

import attachment, { type Attachment } from '@hcengineering/attachment'
import contact, { type Employee } from '@hcengineering/contact'
import core, {
  type AccountUuid,
  type ApplyOperations,
  type Doc,
  type Permission,
  type Ref,
  type Role,
  type TypedSpace
} from '@hcengineering/core'
import notification from '@hcengineering/notification'
import questions from '@hcengineering/questions'
import training, {
  type Training,
  type TrainingAttempt,
  type TrainingRequest,
  TrainingAttemptState,
  TrainingState
} from '@hcengineering/training'
import {
  canViewTrainingQuestions,
  cancelTrainingRequest,
  createTraining,
  createTrainingQuestion,
  createTrainingRequest,
  createTrainingRevision,
  deleteTrainingQuestion,
  deleteTraining,
  duplicateTraining,
  findAssignmentTargets,
  fromNative,
  getTrainingResults,
  loadRequest,
  loadTraining,
  normalizeDueDate,
  orderQuestions,
  parseDueDate,
  publishTraining,
  reorderTrainingQuestions,
  searchTrainings,
  searchTrainingRequests,
  sendTrainingRequestReminder,
  toNative,
  updateTraining,
  updateTrainingQuestion,
  updateTrainingRequestTrainees,
  type NativeQuestion,
  type TrainingAccess,
  type TrainingContext
} from '..'

const me = 'employee-me' as Ref<Employee>
const other = 'employee-other' as Ref<Employee>
const accountId = 'account-me' as AccountUuid
const otherAccountId = 'account-other' as AccountUuid
const spaceId = training.space.Trainings
const roleId = training.role.QualifiedUser

function trainingDoc (overrides: Partial<Training> = {}): Training {
  const doc: Partial<Training> = {
    _id: 'training-1' as Ref<Training>,
    _class: training.class.Training,
    space: spaceId,
    title: 'Safety',
    code: 'TR-1',
    revision: 1,
    state: TrainingState.Draft,
    owner: me,
    author: me,
    description: '',
    passingScore: 100,
    modifiedOn: 10,
    releasedOn: null,
    releasedBy: null,
    attachments: 0,
    questions: 0,
    requests: 0,
    ...overrides
  }
  return doc as Training
}

function employeeDoc (id = me): Employee {
  const doc: Partial<Employee> = {
    _id: id,
    _class: contact.class.Person,
    name: id,
    active: true,
    personUuid: id === me ? accountId : otherAccountId
  }
  return doc as Employee
}

function requestDoc (parent: Training, overrides: Partial<TrainingRequest> = {}): TrainingRequest {
  const doc: Partial<TrainingRequest> = {
    _id: 'request-1' as Ref<TrainingRequest>,
    _class: training.class.TrainingRequest,
    space: parent.space,
    attachedTo: parent._id,
    attachedToClass: parent._class,
    collection: 'requests',
    owner: me,
    trainees: [other],
    modifiedOn: 20,
    dueDate: null,
    maxAttempts: null,
    attempts: 0,
    canceledOn: null,
    canceledBy: null,
    ...overrides
  }
  return doc as TrainingRequest
}

function questionDoc (parent: Training, overrides: Partial<NativeQuestion> = {}): NativeQuestion {
  const doc: Partial<NativeQuestion> = {
    _id: 'question-1' as Ref<NativeQuestion>,
    _class: questions.class.SingleChoiceAssessment,
    space: parent.space,
    attachedTo: parent._id,
    attachedToClass: parent._class,
    collection: 'questions',
    title: 'Choose',
    rank: '0|hzzzzz:',
    questionData: { options: [{ label: 'A' }, { label: 'B' }] },
    assessmentData: { correctIndex: 1 },
    owner: me,
    releasedOn: null,
    releasedBy: null,
    modifiedOn: 30,
    ...overrides
  }
  return doc as NativeQuestion
}

function matches (doc: Doc, query: Record<string, unknown>): boolean {
  const record = doc as unknown as Record<string, unknown>
  return Object.entries(query).every(([key, value]) => {
    if (value !== null && typeof value === 'object' && '$in' in value) {
      const values = value.$in as unknown[]
      return values.includes(record[key])
    }
    return record[key] === value
  })
}

interface FakeTx {
  match: jest.Mock
  notMatch: jest.Mock
  update: jest.Mock
  remove: jest.Mock
  createDoc: jest.Mock
  addCollection: jest.Mock
  commit: jest.Mock
}

interface FakeClient {
  findOne: jest.Mock
  findAll: jest.Mock
  apply: jest.Mock
  update: jest.Mock
}

interface SetupResult {
  ctx: TrainingContext
  client: FakeClient
  tx: FakeTx
  txOps: ApplyOperations
  all: Doc[]
}

function setup (docs: Doc[], permissions: Array<Ref<Permission>> = [], success = true): SetupResult {
  const space: Partial<TypedSpace> = {
    _id: spaceId,
    _class: core.class.TypedSpace,
    type: training.spaceType.Trainings,
    modifiedOn: 1
  }
  const role: Partial<Role> = { _id: roleId, name: 'Author', attachedTo: training.spaceType.Trainings, permissions }
  const all = [space as TypedSpace, employeeDoc(), employeeDoc(other), ...docs]
  const query = (clazz: string, filter: Record<string, unknown>): Doc[] =>
    all.filter((d) => {
      const kind =
        d._class === clazz ||
        (clazz === contact.mixin.Employee && 'personUuid' in d) ||
        (clazz === questions.class.Question && 'questionData' in d)
      return kind && matches(d, filter)
    })
  const tx = {
    match: jest.fn(),
    notMatch: jest.fn(),
    update: jest.fn(async () => ({})),
    remove: jest.fn(async () => ({})),
    createDoc: jest.fn(async () => 'created-doc'),
    addCollection: jest.fn(async () => 'created-child'),
    commit: jest.fn(async () => ({ result: success }))
  }
  const client = {
    findOne: jest.fn(async (clazz: string, filter: Record<string, unknown>) => {
      if (clazz === core.class.Sequence) return { _id: 'sequence', sequence: 2 }
      return query(clazz, filter)[0]
    }),
    findAll: jest.fn(async (clazz: string, filter: Record<string, unknown>) => query(clazz, filter)),
    apply: jest.fn(() => tx),
    update: jest.fn(async () => ({ object: { sequence: 2 } }))
  }
  const model = {
    findAllSync: jest.fn((clazz: string) =>
      clazz === core.class.Role
        ? [role]
        : [{ _id: training.spaceType.Trainings, targetClass: training.mixin.TrainingsTypeData }]
    )
  }
  const assignment: Record<string, unknown> = { [roleId]: [accountId] }
  const hierarchy = {
    as: jest.fn(() => assignment),
    getAllAttributes: jest.fn(
      () =>
        new Map(
          [
            '_id',
            '_class',
            'space',
            'modifiedOn',
            'modifiedBy',
            'createdOn',
            'createdBy',
            'attachedTo',
            'attachedToClass',
            'collection'
          ].map((k) => [k, {}])
        )
    )
  }
  const partial: Partial<TrainingContext> = {
    client: client as unknown as TrainingContext['client'],
    model: model as unknown as TrainingContext['model'],
    hierarchy: hierarchy as unknown as TrainingContext['hierarchy']
  }
  return {
    ctx: partial as TrainingContext,
    client,
    tx,
    txOps: tx as unknown as ApplyOperations,
    all
  }
}

function makeAccess (
  employee: Ref<Employee> = me,
  permissions: Array<Ref<Permission>> = [],
  roles?: Role[],
  assignments: Record<string, AccountUuid[]> = { [roleId]: [accountId] }
): TrainingAccess {
  const role: Partial<Role> = {
    _id: roleId,
    name: 'Author',
    attachedTo: training.spaceType.Trainings,
    permissions
  }
  const roleDoc = role as Role
  const set = new Set(permissions)
  return {
    employee,
    hasPermission: (permission) => set.has(permission),
    roles: roles ?? [roleDoc],
    assignments
  }
}

const content = { kind: 'single_choice' as const, title: 'Choose', options: ['A', 'B'], correctIndex: 1 }

describe('training access and validation', () => {
  it('requires both overview and question permissions to read another owner answer keys', async () => {
    const doc = trainingDoc({ owner: other })
    const q = questionDoc(doc)
    const onlyQuestion = setup([doc, q], [training.permission.ViewSomeoneElsesTrainingQuestions])
    const access1 = makeAccess(me, [training.permission.ViewSomeoneElsesTrainingQuestions])
    expect(canViewTrainingQuestions(access1, doc)).toBe(false)
    await expect(
      createTrainingQuestion(onlyQuestion.ctx, onlyQuestion.txOps, access1, doc, content)
    ).rejects.toMatchObject({
      code: 'forbidden'
    })
    const both = makeAccess(me, [
      training.permission.ViewSomeoneElsesTrainingQuestions,
      training.permission.ViewSomeoneElsesTrainingOverview
    ])
    expect(canViewTrainingQuestions(both, doc)).toBe(true)
    await expect(
      createTrainingQuestion(onlyQuestion.ctx, onlyQuestion.txOps, both, doc, content)
    ).rejects.toMatchObject({
      code: 'forbidden'
    })
  })

  it('maps ordering answers between API and native positions', () => {
    const input = { kind: 'ordering' as const, title: 'Order', options: ['A', 'B', 'C'], correctOrder: [2, 0, 1] }
    expect(toNative(input).assessmentData).toEqual({ correctOrder: [2, 3, 1] })
    const native = questionDoc(trainingDoc(), {
      _class: questions.class.OrderingAssessment,
      title: 'Order',
      questionData: { options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] },
      assessmentData: { correctOrder: [2, 3, 1] }
    })
    expect(fromNative(native)).toEqual(input)
  })
})

describe('training lifecycle', () => {
  it('creates a draft owned by the authenticated employee', async () => {
    const { ctx, txOps, tx } = setup([], [training.permission.CreateTraining])
    await createTraining(ctx, makeAccess(me, [training.permission.CreateTraining]), txOps, {
      title: 'New',
      description: '',
      passingScore: 100
    })
    expect(tx.notMatch).toHaveBeenCalledWith(training.class.Training, { space: spaceId, code: 'TR-2' })
    expect(tx.createDoc).toHaveBeenCalledWith(
      training.class.Training,
      spaceId,
      expect.objectContaining({ state: TrainingState.Draft, owner: me, code: 'TR-2', revision: 1 })
    )
  })

  it('updates only an owned draft and requires at least one field', async () => {
    const doc = trainingDoc()
    const { txOps, tx } = setup([doc])
    await updateTraining(txOps, makeAccess(), doc, { title: 'New' })
    expect(tx.update).toHaveBeenCalledWith(doc, { title: 'New' }, false, expect.any(Number))
    await expect(updateTraining(txOps, makeAccess(), doc, {})).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('publishes and archives only previous releases of the same code', async () => {
    const doc = trainingDoc()
    const old = trainingDoc({ _id: 'old' as Ref<Training>, state: TrainingState.Released, revision: 0 })
    const otherTraining = trainingDoc({
      _id: 'unrelated' as Ref<Training>,
      code: 'TR-9',
      state: TrainingState.Released
    })
    const { ctx, txOps, tx } = setup([
      doc,
      old,
      otherTraining,
      questionDoc(doc),
      questionDoc(old, { _id: 'old-question' as Ref<NativeQuestion> })
    ])
    await publishTraining(ctx, txOps, makeAccess(), doc)
    expect(tx.update).toHaveBeenCalledWith(old, { state: TrainingState.Archived })
    expect(tx.update).not.toHaveBeenCalledWith(otherTraining, expect.anything())
    expect(tx.update).toHaveBeenCalledWith(
      doc,
      expect.objectContaining({ state: TrainingState.Released, releasedBy: me }),
      false,
      expect.any(Number)
    )
  })

  it('rejects publication or deletion of released revisions', async () => {
    const doc = trainingDoc({ state: TrainingState.Released })
    const { ctx, txOps } = setup([doc])
    await expect(publishTraining(ctx, txOps, makeAccess(), doc)).rejects.toMatchObject({ code: 'invalid_state' })
    await expect(deleteTraining(ctx, txOps, makeAccess(), doc)).rejects.toMatchObject({ code: 'invalid_state' })
  })

  it('soft-deletes a draft without deleting blobs', async () => {
    const doc = trainingDoc()
    const { ctx, txOps, tx } = setup([doc])
    await deleteTraining(ctx, txOps, makeAccess(), doc)
    expect(tx.update).toHaveBeenCalledWith(doc, { state: TrainingState.Deleted }, false, expect.any(Number))
    expect(tx.remove).not.toHaveBeenCalled()
  })

  it('creates the next revision and guards a single draft', async () => {
    const doc = trainingDoc({ state: TrainingState.Released, revision: 3 })
    const { ctx, txOps, tx } = setup([doc], [training.permission.CreateTraining])
    await createTrainingRevision(ctx, txOps, makeAccess(me, [training.permission.CreateTraining]), doc)
    expect(tx.notMatch).toHaveBeenCalledWith(training.class.Training, {
      space: spaceId,
      code: 'TR-1',
      state: TrainingState.Draft
    })
    expect(tx.createDoc).toHaveBeenCalledWith(
      training.class.Training,
      spaceId,
      expect.objectContaining({ code: 'TR-1', revision: 4, state: TrainingState.Draft })
    )
  })

  it('duplicates question content and attachment references without copying blobs', async () => {
    const doc = trainingDoc()
    const q = questionDoc(doc)
    const partialFile: Partial<Attachment> = {
      _id: 'file-1' as Ref<Attachment>,
      _class: attachment.class.Attachment,
      space: spaceId,
      attachedTo: doc._id,
      attachedToClass: doc._class,
      collection: 'attachments',
      name: 'Guide',
      file: 'shared-blob' as Attachment['file'],
      type: 'text/plain',
      size: 5,
      lastModified: 1
    }
    const file = partialFile as Attachment
    const { ctx, txOps, tx } = setup([doc, q, file], [training.permission.CreateTraining])
    await duplicateTraining(ctx, txOps, makeAccess(me, [training.permission.CreateTraining]), doc)
    expect(tx.createDoc).toHaveBeenCalledWith(
      training.class.Training,
      spaceId,
      expect.objectContaining({ code: 'TR-2', revision: 1 })
    )
    expect(tx.addCollection).toHaveBeenCalledWith(
      file._class,
      spaceId,
      'created-doc',
      doc._class,
      'attachments',
      expect.objectContaining({ file: 'shared-blob' })
    )
    expect(tx.addCollection).toHaveBeenCalledWith(
      q._class,
      spaceId,
      'created-doc',
      doc._class,
      'questions',
      expect.objectContaining({ assessmentData: { correctIndex: 1 }, owner: me, releasedOn: null })
    )
  })
})

describe('questions', () => {
  it('creates a question and advances the training version', async () => {
    const doc = trainingDoc()
    const { ctx, txOps, tx } = setup([doc])
    await createTrainingQuestion(ctx, txOps, makeAccess(), doc, content)
    expect(tx.addCollection).toHaveBeenCalledWith(
      questions.class.SingleChoiceAssessment,
      spaceId,
      doc._id,
      doc._class,
      'questions',
      expect.objectContaining({ assessmentData: { correctIndex: 1 }, owner: me })
    )
    expect(tx.update).toHaveBeenCalledWith(doc, { title: doc.title }, false, expect.any(Number))
  })

  it('updates, deletes and reorders only editable questions in an owned draft', async () => {
    const doc = trainingDoc()
    const q = questionDoc(doc)
    const { txOps, tx } = setup([doc, q])
    await updateTrainingQuestion(txOps, makeAccess(), doc, q, content)
    expect(tx.update).toHaveBeenCalledWith(
      q,
      expect.objectContaining({ assessmentData: { correctIndex: 1 } }),
      false,
      expect.any(Number)
    )
    await deleteTrainingQuestion(txOps, makeAccess(), doc, q)
    expect(tx.remove).toHaveBeenCalledWith(q)
    await reorderTrainingQuestions(txOps, makeAccess(), doc, orderQuestions([q], [q._id]))
    expect(tx.update).toHaveBeenCalledWith(
      q,
      expect.objectContaining({ rank: expect.any(String) }),
      false,
      expect.any(Number)
    )
  })

  it('rejects ownership and release guards inside a draft', async () => {
    const doc = trainingDoc()
    for (const q of [questionDoc(doc, { owner: other }), questionDoc(doc, { releasedOn: 1 })]) {
      const { txOps, tx } = setup([doc, q])
      await expect(updateTrainingQuestion(txOps, makeAccess(), doc, q, content)).rejects.toMatchObject({
        code: 'forbidden'
      })
      await expect(deleteTrainingQuestion(txOps, makeAccess(), doc, q)).rejects.toMatchObject({
        code: 'forbidden'
      })
      await expect(reorderTrainingQuestions(txOps, makeAccess(), doc, [q])).rejects.toMatchObject({
        code: 'forbidden'
      })
      expect(tx.commit).not.toHaveBeenCalled()
    }
  })
})

describe('assignments and reminders', () => {
  it('expands role membership to a deduplicated snapshot of active employees', async () => {
    const doc = trainingDoc({ state: TrainingState.Released })
    const { ctx, txOps, tx } = setup([doc])
    await createTrainingRequest(ctx, txOps, makeAccess(), doc, {
      traineeIds: [me, other],
      roleIds: [roleId],
      maxAttempts: 3
    })
    expect(tx.addCollection).toHaveBeenCalledWith(
      training.class.TrainingRequest,
      spaceId,
      doc._id,
      doc._class,
      'requests',
      expect.objectContaining({ trainees: [me, other], owner: me, maxAttempts: 3, dueDate: null })
    )
  })

  it('rejects drafts, empty recipients, invalid employees and past deadlines', async () => {
    const draft = trainingDoc()
    const draftSetup = setup([draft])
    await expect(
      createTrainingRequest(draftSetup.ctx, draftSetup.txOps, makeAccess(), draft, { traineeIds: [other] })
    ).rejects.toMatchObject({ code: 'invalid_state' })
    const released = trainingDoc({ state: TrainingState.Released })
    const { ctx, txOps } = setup([released])
    for (const data of [
      { traineeIds: [] },
      { traineeIds: ['missing'] },
      { roleIds: ['missing'] },
      { traineeIds: [other], dueDate: '2000-01-01T00:00:00Z' },
      { traineeIds: [other], dueDate: '2099-01-01' }
    ]) {
      await expect(createTrainingRequest(ctx, txOps, makeAccess(), released, data)).rejects.toThrow()
    }
  })

  it('validates due dates with timezone and calendar checks', () => {
    expect(normalizeDueDate(null)).toBeNull()
    expect(parseDueDate('2099-01-01T10:00:00+07:00')).toBe(Date.parse('2099-01-01T03:00:00Z'))
    expect(() => parseDueDate('2099-01-01T10:00:00')).toThrow()
    expect(() => parseDueDate('2099-02-30T10:00:00Z')).toThrow()
    expect(() => parseDueDate('2099-01-01T24:00:00Z')).toThrow()
  })

  it('updates and cancels an owned assignment and rejects stale ownership', async () => {
    const doc = trainingDoc()
    const request = requestDoc(doc)
    const { ctx, txOps, tx } = setup([doc, request])
    await updateTrainingRequestTrainees(ctx, txOps, makeAccess(), request, [me])
    expect(tx.update).toHaveBeenCalledWith(request, { trainees: [me] }, false, expect.any(Number))
    await cancelTrainingRequest(txOps, makeAccess(), request)
    expect(tx.update).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ canceledBy: me }),
      false,
      expect.any(Number)
    )
  })

  it('searches sent assignments by ViewSomeoneElsesSentRequest and results separately', async () => {
    const doc = trainingDoc({ releasedOn: 100 })
    const own = requestDoc(doc)
    const foreign = requestDoc(doc, { _id: 'other-request' as Ref<TrainingRequest>, owner: other })
    const sentOnly = setup([doc, own, foreign])
    expect(
      await searchTrainingRequests(
        sentOnly.ctx,
        makeAccess(me, [training.permission.ViewSomeoneElsesSentRequest]),
        doc,
        {}
      )
    ).toMatchObject({ total: 2 })
    const resultsOnly = setup([doc, own, foreign])
    expect(
      await searchTrainingRequests(
        resultsOnly.ctx,
        makeAccess(me, [training.permission.ViewSomeoneElsesTraineesResults]),
        doc,
        {}
      )
    ).toMatchObject({ total: 1 })
  })

  it('queues the reminder only for recipients without a passed attempt', async () => {
    const doc = trainingDoc()
    const request = requestDoc(doc, { trainees: [me, other] })
    const attempt = {
      _id: 'attempt-1' as Ref<TrainingAttempt>,
      _class: training.class.TrainingAttempt,
      attachedTo: request._id,
      attachedToClass: request._class,
      collection: 'attempts',
      space: request.space,
      owner: other,
      seqNumber: 1,
      state: TrainingAttemptState.Passed,
      score: 100,
      submittedOn: 100,
      submittedBy: other,
      assessmentsTotal: 1,
      assessmentsPassed: 1,
      answers: 1
    } as unknown as TrainingAttempt
    const { ctx, txOps, tx } = setup([doc, request, attempt])
    const result = await sendTrainingRequestReminder(ctx, txOps, makeAccess(), request)
    expect(result).toEqual({ id: request._id, recipientCount: 1, queued: true })
    expect(tx.createDoc).toHaveBeenCalledWith(
      notification.class.OnDemandNotification,
      spaceId,
      expect.objectContaining({
        targets: [accountId],
        objectId: request._id,
        notificationType: training.ids.TrainingDeadlineReminder
      })
    )
  })

  it('does not queue reminders for canceled assignments', async () => {
    const doc = trainingDoc()
    const request = requestDoc(doc, { canceledOn: 50 })
    const { ctx, txOps, tx } = setup([doc, request])
    await expect(sendTrainingRequestReminder(ctx, txOps, makeAccess(), request)).rejects.toMatchObject({
      code: 'invalid_state'
    })
    expect(tx.createDoc).not.toHaveBeenCalled()
  })
})

describe('read models', () => {
  it('limits results even for a training owner without results permission', async () => {
    const doc = trainingDoc({ releasedOn: 100 })
    const own = requestDoc(doc)
    const foreign = requestDoc(doc, { _id: 'foreign-request' as Ref<TrainingRequest>, owner: other })
    const attempt = {
      _id: 'attempt-1' as Ref<TrainingAttempt>,
      _class: training.class.TrainingAttempt,
      attachedTo: own._id,
      attachedToClass: own._class,
      collection: 'attempts',
      space: own.space,
      owner: other,
      seqNumber: 1,
      state: TrainingAttemptState.Passed,
      score: 100,
      submittedOn: 100,
      submittedBy: other,
      assessmentsTotal: 1,
      assessmentsPassed: 1,
      answers: 1
    } as unknown as TrainingAttempt
    const { ctx, client } = setup([doc, own, foreign, attempt])
    const result = await getTrainingResults(ctx, makeAccess(), doc, {})
    expect(result).toMatchObject({
      total: 1,
      summary: { assigned: 1, passed: 1 },
      items: [{ requestId: own._id, state: 'passed', attempts: [{ score: 100 }] }]
    })
    expect(client.findAll.mock.calls.every((c) => c[0] !== questions.class.Answer)).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/answerData|assessmentData|assessmentsTotal/)
  })

  it('loads requests only through valid training parents', async () => {
    const doc = trainingDoc()
    const request = requestDoc(doc)
    const { ctx } = setup([doc, request])
    await expect(loadRequest(ctx, request._id)).resolves.toBe(request)
    await expect(loadTraining(ctx, doc._id)).resolves.toBe(doc)
  })
  it('filters trainings before pagination and excludes archives by default', async () => {
    const own = trainingDoc()
    const foreign = trainingDoc({ _id: 'foreign' as Ref<Training>, owner: other })
    const archived = trainingDoc({ _id: 'old' as Ref<Training>, state: TrainingState.Archived })
    const { ctx } = setup([foreign, own, archived])
    expect(await searchTrainings(ctx, makeAccess(), { limit: 1 })).toMatchObject({
      items: [{ id: own._id }],
      total: 1,
      nextOffset: null
    })
    expect(await searchTrainings(ctx, makeAccess(), { state: 'archived' })).toMatchObject({
      items: [{ id: archived._id }]
    })
  })

  it('returns employee and role assignment targets without selecting a name', async () => {
    const { ctx } = setup([], [training.permission.CreateTraining])
    expect(
      await findAssignmentTargets(ctx, makeAccess(me, [training.permission.CreateTraining]), { kind: 'role' })
    ).toMatchObject({
      items: [{ id: roleId, kind: 'role' }],
      total: 1
    })
  })
})
