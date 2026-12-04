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

import core, {
  ClassifierKind,
  TxOperations,
  TxProcessor,
  toFindResult,
  type AnyAttribute,
  type AttachedDoc,
  type Class,
  type Client,
  type Collection,
  type Doc,
  type DocumentQuery,
  type FindResult,
  type Hierarchy,
  type PersonId,
  type Ref,
  type RefTo,
  type Tx,
  type TxApplyIf,
  type TxMixin,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import documents, { type Document } from '@hcengineering/controlled-documents'
import attachment from '@hcengineering/attachment'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { parseDocumentCleanupSelection } from './document-cleanup'
import {
  applyDocumentCleanupPlan,
  createDocumentCleanupPlan,
  parseDocumentCleanupPlan,
  type ApplyDocumentCleanupOptions
} from './document-cleanup-plan'
import { counterFixture, documentFixture, templateFixture, TEMPLATE } from './document-cleanup.test-utils'

const WORKSPACE = 'workspace-one' as WorkspaceUuid
const ORIGIN = 'export:class:ExportOrigin' as Ref<Class<Doc>>
const COMMENT = 'test:class:Comment' as Ref<Class<Doc>>

function plain (id: string, _class: Ref<Class<Doc>>, extra: Record<string, unknown> = {}): Doc {
  const document: Doc = {
    _id: id as Ref<Doc>,
    _class,
    space: core.space.Workspace,
    modifiedOn: 1,
    modifiedBy: 'test-user' as PersonId
  }
  Object.assign(document, extra)
  return document
}

function collection (of: Ref<Class<Doc>>): AnyAttribute {
  const type: Collection<AttachedDoc> = { _class: core.class.Collection, label: getEmbeddedLabel('Items'), of }
  const attribute: Partial<AnyAttribute> = { type }
  return attribute as AnyAttribute
}

function reference (to: Ref<Class<Doc>>): AnyAttribute {
  const type: RefTo<Doc> = { _class: core.class.RefTo, label: getEmbeddedLabel('Reference'), to }
  const attribute: Partial<AnyAttribute> = { type }
  return attribute as AnyAttribute
}

class WorkspaceClient {
  readonly stored = new Map<string, Doc>()
  readonly transactions: Tx[] = []
  rejectCommit = false
  readonly attributes = new Map<string, Map<string, AnyAttribute>>([
    [documents.class.DocumentMeta, new Map([['documents', collection(documents.class.Document)]])],
    [documents.class.ProjectMeta, new Map([['documents', collection(documents.class.ProjectDocument)]])],
    [documents.class.ProjectDocument, new Map([['document', reference(documents.class.Document)]])],
    [
      documents.class.Document,
      new Map([
        ['comments', collection(COMMENT)],
        ['related', reference(documents.class.Document)],
        ['attachments', collection(attachment.class.Attachment)]
      ])
    ],
    [attachment.class.Attachment, new Map([['file', reference(core.class.Blob)]])],
    [attachment.class.Drawing, new Map([['parent', reference(core.class.Blob)]])]
  ])

  constructor () {
    this.add(templateFixture(2))
    this.add(counterFixture(2))
    const selected = documentFixture(2)
    Object.assign(selected, {
      attachedTo: 'meta-two',
      attachedToClass: documents.class.DocumentMeta,
      collection: 'documents'
    })
    this.add(selected)
    this.add(documentFixture(1))
    this.add(plain('meta-two', documents.class.DocumentMeta))
    this.add(plain('project-meta-two', documents.class.ProjectMeta, { meta: 'meta-two' }))
    this.add(
      plain('project-link-two', documents.class.ProjectDocument, {
        attachedTo: 'project-meta-two',
        attachedToClass: documents.class.ProjectMeta,
        collection: 'documents',
        document: selected._id
      })
    )
    this.add(
      plain('comment-two', COMMENT, {
        attachedTo: selected._id,
        attachedToClass: selected._class,
        collection: 'comments'
      })
    )
    this.add(plain('origin-two', ORIGIN, { targetId: selected._id }))
  }

  add (document: Doc): void {
    const cloned = structuredClone(document)
    if (cloned._id === TEMPLATE) {
      Object.assign(cloned, {
        [documents.mixin.DocumentTemplate]: {
          sequence: Reflect.get(cloned, 'sequence'),
          docPrefix: Reflect.get(cloned, 'docPrefix')
        }
      })
    }
    this.stored.set(cloned._id, cloned)
  }

  getHierarchy (): Hierarchy {
    const known = new Set([
      documents.class.Document,
      documents.class.DocumentMeta,
      documents.class.ProjectMeta,
      documents.class.ProjectDocument,
      COMMENT,
      ORIGIN,
      core.class.CustomSequence,
      attachment.class.Attachment,
      attachment.class.Drawing
    ])
    const hierarchy: Partial<Hierarchy> = {
      getClass: jest.fn().mockImplementation((_id: Ref<Class<Doc>>) => {
        const definition: Partial<Class<Doc>> = { _id, kind: ClassifierKind.CLASS }
        return definition as Class<Doc>
      }),
      findClass: jest
        .fn()
        .mockImplementation((_id: Ref<Class<Doc>>) => (known.has(_id) ? hierarchy.getClass?.(_id) : undefined)),
      getAllAttributes: jest.fn().mockImplementation((_class: string) => this.attributes.get(_class) ?? new Map()),
      hasMixin: jest.fn().mockImplementation((document: Doc, mixin: string) => Reflect.has(document, mixin)),
      isMixin: jest.fn().mockImplementation((_class: string) => _class === documents.mixin.DocumentTemplate),
      isDerived: jest
        .fn()
        .mockImplementation((_class: string, base: string) => _class === base || base === core.class.Doc),
      findDomain: jest.fn().mockReturnValue('documents'),
      getDescendants: jest.fn().mockReturnValue([...known])
    }
    return hierarchy as Hierarchy
  }

  async findAll<T extends Doc>(_class: Ref<Class<T>>, query: DocumentQuery<T>): Promise<FindResult<T>> {
    const found: Doc[] = []
    for (const document of this.stored.values()) {
      const mixin: unknown = Reflect.get(document, documents.mixin.DocumentTemplate)
      if (_class === documents.mixin.DocumentTemplate ? mixin === undefined : document._class !== _class) continue
      const view: Doc = { ...document }
      if (_class === documents.mixin.DocumentTemplate) Object.assign(view, mixin)
      if (
        Object.entries(query).every(([key, expected]) => {
          const actual: unknown = Reflect.get(view, key)
          if (typeof expected === 'object' && expected !== null && '$in' in expected && Array.isArray(expected.$in)) {
            return Array.isArray(actual)
              ? actual.some((value) => expected.$in.includes(value))
              : expected.$in.includes(actual)
          }
          return actual === expected
        })
      ) {
        found.push(structuredClone(view))
      }
    }
    return toFindResult(found as T[])
  }

  private remove (id: string): void {
    const document = this.stored.get(id)
    if (document === undefined) return
    this.stored.delete(id)
    for (const attribute of this.attributes.get(document._class)?.values() ?? []) {
      if (attribute.type._class !== core.class.Collection) continue
      const of = (attribute.type as Collection<AttachedDoc>).of
      for (const child of [...this.stored.values()]) {
        if (child._class === of && Reflect.get(child, 'attachedTo') === id) this.remove(child._id)
      }
    }
  }

  async tx (transaction: Tx): Promise<{ success: boolean, serverTime: number }> {
    this.transactions.push(transaction)
    const apply = transaction as TxApplyIf
    for (const condition of apply.match ?? []) {
      if ((await this.findAll(condition._class, condition.query)).length === 0) return { success: false, serverTime: 0 }
    }
    if (this.rejectCommit) return { success: false, serverTime: 0 }
    for (const tx of apply.txes) {
      if (tx._class === core.class.TxRemoveDoc) {
        this.remove(tx.objectId)
      } else {
        const document = this.stored.get(tx.objectId)
        if (document === undefined) throw new Error('Missing update target')
        if (tx._class === core.class.TxMixin) TxProcessor.updateMixin4Doc(document, tx as TxMixin<Doc, Doc>)
        else TxProcessor.updateDoc2Doc(document, tx as TxUpdateDoc<Doc>)
      }
    }
    return { success: true, serverTime: 0 }
  }

  operations (): TxOperations {
    return new TxOperations(this as unknown as Client, 'test-user' as PersonId)
  }
}

describe('Saved document cleanup plans', () => {
  it('enumerates collection cascades, orphan metadata and export origins without writing', async () => {
    const client = new WorkspaceClient()
    const plan = await createDocumentCleanupPlan(client.operations(), WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    expect(plan.report.issues).toEqual([])
    expect(plan.removals.map((entry) => entry.document._id)).toEqual([
      'comment-two',
      'document-2',
      'meta-two',
      'origin-two',
      'project-link-two',
      'project-meta-two'
    ])
    expect(plan.removals.find((entry) => entry.document._id === 'document-2')?.cascadeFrom).toBe('meta-two')
    expect(client.transactions).toHaveLength(0)
    expect(plan.counterResets[0].value).toBe(1)
  })

  it('applies the reviewed removals and counter resets and is idempotent', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    const saved = parseDocumentCleanupPlan(JSON.parse(JSON.stringify(plan)))
    const options: ApplyDocumentCleanupOptions = { resetSequences: true, maintenanceConfirmed: true }
    expect(await applyDocumentCleanupPlan(ops, WORKSPACE, saved, options)).toMatchObject({
      removed: 6,
      alreadyApplied: false
    })
    expect(client.stored.has('document-1')).toBe(true)
    expect(Reflect.get(client.stored.get(TEMPLATE) ?? {}, documents.mixin.DocumentTemplate)).toMatchObject({
      sequence: 1
    })
    expect(Reflect.get(client.stored.get(counterFixture(2)._id) ?? {}, 'sequence')).toBe(1)
    const count = client.transactions.length
    expect(await applyDocumentCleanupPlan(ops, WORKSPACE, saved, options)).toEqual({ removed: 0, alreadyApplied: true })
    expect(client.transactions).toHaveLength(count)
  })

  it('does not change counters unless reset is explicitly requested', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    await applyDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupPlan(plan), {
      resetSequences: false,
      maintenanceConfirmed: true
    })
    expect(Reflect.get(client.stored.get(counterFixture(2)._id) ?? {}, 'sequence')).toBe(2)
  })

  it('does not delete a newly created document reusing the code when a completed plan is rerun', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    const saved = parseDocumentCleanupPlan(plan)
    const options: ApplyDocumentCleanupOptions = { resetSequences: true, maintenanceConfirmed: true }
    await applyDocumentCleanupPlan(ops, WORKSPACE, saved, options)
    client.add(documentFixture(2, { _id: 'replacement-document' as Ref<Document> }))
    client.add(counterFixture(2))
    await expect(applyDocumentCleanupPlan(ops, WORKSPACE, saved, options)).resolves.toMatchObject({
      alreadyApplied: true
    })
    expect(client.stored.has('replacement-document')).toBe(true)
    expect(Reflect.get(client.stored.get(counterFixture(2)._id) ?? {}, 'sequence')).toBe(2)
  })

  it('does not claim success or change counters when transaction guards reject the cleanup', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    client.rejectCommit = true
    await expect(
      applyDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupPlan(plan), {
        resetSequences: true,
        maintenanceConfirmed: true
      })
    ).rejects.toThrow('guards failed')
    expect(client.stored.has('document-2')).toBe(true)
    expect(Reflect.get(client.stored.get(counterFixture(2)._id) ?? {}, 'sequence')).toBe(2)
  })

  it('refuses stale data and leaves all records unchanged', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    const changed = client.stored.get('document-1')
    if (changed === undefined) throw new Error('Missing fixture')
    Object.assign(changed, { title: 'Changed since dry-run' })
    await expect(
      applyDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupPlan(plan), {
        resetSequences: true,
        maintenanceConfirmed: true
      })
    ).rejects.toThrow('changed since dry-run')
    expect(client.transactions).toHaveLength(0)
  })

  it('blocks retained references instead of deleting their target', async () => {
    const client = new WorkspaceClient()
    const retained = client.stored.get('document-1')
    if (retained === undefined) throw new Error('Missing fixture')
    Object.assign(retained, { related: 'document-2' })
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    expect(plan.report.issues.join()).toContain('Retained document document-1')
    await expect(
      applyDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupPlan(plan), {
        resetSequences: false,
        maintenanceConfirmed: true
      })
    ).rejects.toThrow('blocked')
    expect(client.transactions).toHaveLength(0)
  })

  it('preserves metadata and hierarchy entries shared with a retained version', async () => {
    const client = new WorkspaceClient()
    const retained = documentFixture(2, { _id: 'retained-version' as Ref<Document>, minor: 1 })
    Object.assign(retained, {
      attachedTo: 'meta-two',
      attachedToClass: documents.class.DocumentMeta,
      collection: 'documents'
    })
    client.add(retained)
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection(undefined, 'document-2'))
    expect(plan.removals.some((entry) => entry.document._id === 'meta-two')).toBe(false)
    expect(plan.removals.some((entry) => entry.document._id === 'project-meta-two')).toBe(false)
    expect(plan.report.numbering[0].stillUsedNumbers).toEqual([2])
    await applyDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupPlan(plan), {
      resetSequences: true,
      maintenanceConfirmed: true
    })
    expect(client.stored.has('retained-version')).toBe(true)
    expect(client.stored.has('meta-two')).toBe(true)
    expect(client.stored.has('project-meta-two')).toBe(true)
  })

  it('blocks storage deletion when a retained attachment uses the same blob', async () => {
    const client = new WorkspaceClient()
    client.add(
      plain('selected-attachment', attachment.class.Attachment, { attachedTo: 'document-2', file: 'shared-blob' })
    )
    client.add(
      plain('retained-attachment', attachment.class.Attachment, { attachedTo: 'document-1', file: 'shared-blob' })
    )
    const plan = await createDocumentCleanupPlan(client.operations(), WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    expect(plan.attachmentFilesRemovedByTriggers).toEqual(['shared-blob'])
    expect(plan.report.issues.join()).toContain('Retained document retained-attachment')
    expect(client.transactions).toHaveLength(0)
  })

  it.each(['workspace', 'maintenance', 'partial', 'digest'])('refuses an unsafe plan: %s', async (failure) => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const plan = await createDocumentCleanupPlan(ops, WORKSPACE, parseDocumentCleanupSelection('SOP-2'))
    const saved = parseDocumentCleanupPlan(plan)
    if (failure === 'workspace') saved.workspaceUuid = 'other-workspace' as WorkspaceUuid
    if (failure === 'partial') client.stored.delete('origin-two')
    if (failure === 'digest') saved.digest = '0'.repeat(64)
    await expect(
      applyDocumentCleanupPlan(ops, WORKSPACE, saved, {
        resetSequences: true,
        maintenanceConfirmed: failure !== 'maintenance'
      })
    ).rejects.toThrow()
    expect(client.transactions).toHaveLength(0)
  })
})
