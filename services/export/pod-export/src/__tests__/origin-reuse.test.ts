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
  generateId,
  type Class,
  type Doc,
  type Hierarchy,
  type LowLevelStorage,
  type MeasureContext,
  type Ref,
  type Space,
  type TxOperations,
  type WorkspaceIds
} from '@hcengineering/core'
import { type Pipeline, type StorageAdapter } from '@hcengineering/server-core'
import { CrossWorkspaceExporter, type ExportOptions, type ExportState, type RelationDefinition } from '../workspace'
import { DOCUMENTS, EXPORT_ORIGIN_CLASS, OriginResolver, type VersionDoc } from '../workspace/origin-resolver'
import { AttachmentExporter } from '../workspace/attachment-exporter'

const ControlledDocument = 'documents:class:ControlledDocument' as Ref<Class<Doc>>
const SpaceClass = 'test:class:DocSpace' as Ref<Class<Doc>>

const parents: Record<string, string> = {
  [ControlledDocument]: DOCUMENTS.Document,
  [SpaceClass]: core.class.Space
}

function isDerived (_class: string, base: string): boolean {
  let current: string | undefined = _class
  while (current !== undefined) {
    if (current === base) return true
    current = parents[current]
  }
  return false
}

const hierarchy = {
  isDerived: jest.fn(isDerived),
  findDomain: jest.fn((_class: string) => (isDerived(_class, core.class.Space) ? 'space' : 'documents')),
  getAllAttributes: jest.fn(() => new Map()),
  isMixin: jest.fn(() => false),
  hasMixin: jest.fn(() => false),
  getClass: jest.fn(() => ({ label: 'Document' }))
} as unknown as Hierarchy

function matches (doc: any, query: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(query)) {
    const actual = doc[key]
    if (expected !== null && typeof expected === 'object') {
      if ('$in' in expected && !(expected.$in as any[]).includes(actual)) return false
      if ('$exists' in expected && (actual !== undefined) !== expected.$exists) return false
    } else if (actual !== expected) {
      return false
    }
  }
  return true
}

/** Target workspace kept in memory, shared between export runs. */
class MemoryTarget {
  readonly docs: any[] = []
  private modifiedOn = 0

  getHierarchy (): Hierarchy {
    return hierarchy
  }

  async findAll (
    _class: string,
    query: Record<string, any>,
    options?: { sort?: Record<string, number> }
  ): Promise<any[]> {
    const result = this.docs.filter((d) => isDerived(d._class, _class) && matches(d, query))
    if (options?.sort?.modifiedOn !== undefined) {
      result.sort((a, b) => (a.modifiedOn - b.modifiedOn) * (options.sort?.modifiedOn ?? 1))
    }
    return result
  }

  async updateDoc (_class: string, space: string, id: string, data: Record<string, unknown>): Promise<void> {
    const document = this.docs.find((d) => d._id === id && d._class === _class && d.space === space)
    if (document === undefined) throw new Error(`Document ${id} not found`)
    Object.assign(document, data, { modifiedOn: ++this.modifiedOn })
  }

  async createDoc (_class: string, space: string, data: any, id?: string): Promise<string> {
    const _id = id ?? generateId()
    this.docs.push({ ...data, _id, _class, space, modifiedOn: ++this.modifiedOn })
    return _id
  }

  async addCollection (
    _class: string,
    space: string,
    attachedTo: string,
    attachedToClass: string,
    collection: string,
    data: any,
    id?: string
  ): Promise<string> {
    const _id = id ?? generateId()
    this.docs.push({ ...data, _id, _class, space, attachedTo, attachedToClass, collection, modifiedOn: Date.now() })
    return _id
  }

  byId (id: string): any {
    return this.docs.find((d) => d._id === id)
  }

  of (_class: string): any[] {
    return this.docs.filter((d) => d._class === _class)
  }
}

/** Source workspace kept in memory. */
class MemorySource {
  readonly docs: any[] = []

  add (doc: any): any {
    this.docs.push({ modifiedOn: Date.now(), ...doc })
    return doc
  }

  lowLevel (): LowLevelStorage {
    const inDomain = (domain: string, query: any): any[] =>
      this.docs.filter((d) => hierarchy.findDomain(d._class) === domain && matches(d, query))
    return {
      rawFindAll: async (domain: string, query: any) => inDomain(domain, query),
      traverse: async (domain: string, query: any) => {
        let done = false
        return {
          next: async () => {
            if (done) return null
            done = true
            return inDomain(domain, query)
          },
          close: async () => {}
        }
      }
    } as unknown as LowLevelStorage
  }
}

const context = { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext
const sourceWs: WorkspaceIds = { uuid: 'source-ws' as any, dataId: 'source-ws' as any, url: '' }
const targetWs: WorkspaceIds = { uuid: 'target-ws' as any, dataId: 'target-ws' as any, url: '' }

const relations: RelationDefinition[] = [
  { sourceClass: DOCUMENTS.Document, field: 'template', class: DOCUMENTS.Document, direction: 'forward' },
  { sourceClass: DOCUMENTS.Document, field: 'attachedTo', class: DOCUMENTS.DocumentMeta, direction: 'forward' },
  { sourceClass: DOCUMENTS.Document, field: 'document', class: DOCUMENTS.ProjectDocument, direction: 'inverse' },
  { sourceClass: DOCUMENTS.DocumentMeta, field: 'meta', class: DOCUMENTS.ProjectMeta, direction: 'inverse' },
  { sourceClass: DOCUMENTS.ProjectMeta, field: 'parent', class: DOCUMENTS.DocumentMeta, direction: 'forward' },
  { sourceClass: DOCUMENTS.ProjectDocument, field: 'attachedTo', class: DOCUMENTS.ProjectMeta, direction: 'forward' }
]

const SOURCE_SPACE = '69286daacb49b698d3ea2c51' as Ref<Space>
const TARGET_SPACE = '79286daacb49b698d3ea2c51' as Ref<Space>
const ALICE = 'test:employee:alice'

interface Fixture {
  source: MemorySource
  target: MemoryTarget
}

function createFixture (): Fixture {
  const source = new MemorySource()
  const target = new MemoryTarget()
  source.add({ _id: SOURCE_SPACE, _class: SpaceClass, space: core.space.Space, name: 'Quality documents' })
  target.docs.push({ _id: TARGET_SPACE, _class: SpaceClass, space: core.space.Space, name: 'Quality documents' })
  return { source, target }
}

/** A document (DocumentMeta + hierarchy entry) with its first version. */
function addDocument (
  source: MemorySource,
  data: { title: string, code: string, template?: string }
): {
  meta: string
  version: string
} {
  const meta = generateId()
  const projectMeta = generateId()
  const version = generateId()
  source.add({ _id: meta, _class: DOCUMENTS.DocumentMeta, space: SOURCE_SPACE, title: data.title })
  source.add({
    _id: projectMeta,
    _class: DOCUMENTS.ProjectMeta,
    space: SOURCE_SPACE,
    meta,
    project: 'documents:ids:NoProject'
  })
  addVersion(source, meta, projectMeta, version, { ...data, major: 1, minor: 0 })
  return { meta, version }
}

function addVersion (
  source: MemorySource,
  meta: string,
  projectMeta: string,
  version: string,
  data: { title: string, code: string, template?: string, major: number, minor: number, state?: string }
): void {
  source.add({
    _id: version,
    _class: ControlledDocument,
    space: SOURCE_SPACE,
    attachedTo: meta,
    attachedToClass: DOCUMENTS.DocumentMeta,
    collection: 'documents',
    state: 'effective',
    seqNumber: 1,
    prefix: data.code.split('-')[0],
    ...data
  })
  source.add({
    _id: generateId(),
    _class: DOCUMENTS.ProjectDocument,
    space: SOURCE_SPACE,
    attachedTo: projectMeta,
    attachedToClass: DOCUMENTS.ProjectMeta,
    collection: 'documents',
    project: 'documents:ids:NoProject',
    document: version
  })
}

function projectMetaOf (source: MemorySource, meta: string): string {
  return source.docs.find((d) => d._class === DOCUMENTS.ProjectMeta && d.meta === meta)._id
}

async function runExport (
  { source, target }: Fixture,
  ids: string[],
  options: Partial<ExportOptions> = {}
): ReturnType<CrossWorkspaceExporter['export']> {
  const lowLevel = source.lowLevel()
  const pipelineFactory = async (): Promise<Pipeline> =>
    ({ context: { hierarchy, lowLevelStorage: lowLevel }, findAll: async () => [], close: async () => {} }) as any
  const exporter = new CrossWorkspaceExporter(
    context,
    pipelineFactory,
    target as unknown as TxOperations,
    {} as unknown as StorageAdapter,
    undefined,
    sourceWs,
    targetWs
  )
  return await exporter.export({
    sourceWorkspace: sourceWs,
    targetWorkspace: targetWs,
    sourceQuery: { _id: { $in: ids } } as any,
    _class: ControlledDocument,
    includeAttachments: false,
    skipDeletedObsolete: false,
    relations,
    ...options
  })
}

function versionsOf (target: MemoryTarget, title: string): any[] {
  return target.of(ControlledDocument).filter((d) => d.title === title)
}

describe('Repeated export reuses what earlier exports imported', () => {
  it.each(['deleted', 'obsolete'])(
    'does not reuse a %s target version while another version is alive',
    async (state) => {
      const fixture = createFixture()
      const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })
      expect((await runExport(fixture, [doc.version])).success).toBe(true)
      const imported = versionsOf(fixture.target, 'DOC 1')[0]
      const active: Record<string, unknown> = {
        ...imported,
        _id: generateId(),
        major: 0,
        state: 'effective'
      }
      fixture.target.docs.push(active)
      imported.state = state

      const result = await runExport(fixture, [doc.version])

      expect(result.success).toBe(true)
      expect(result.skippedDocuments.some((entry) => entry.reason === 'alreadyImported')).toBe(true)
      const sourceOrigin = fixture.target.of(EXPORT_ORIGIN_CLASS).find((origin) => origin.sourceId === doc.version)
      const exportState: ExportState = {
        idMapping: new Map(),
        spaceMapping: new Map(),
        processingDocs: new Set(),
        uniqueFieldValues: new Map()
      }
      const resolver = new OriginResolver(
        context,
        fixture.target as unknown as TxOperations,
        exportState,
        sourceWs.uuid
      )
      const sourceDocument: Doc = fixture.source.docs.find((entry) => entry._id === doc.version)
      const existing = await resolver.resolveExisting(sourceDocument, hierarchy, fixture.source.lowLevel())
      expect(existing).toBeUndefined()
      expect(sourceOrigin.targetId).toBe(imported._id)
      const decision = await resolver.planVersion(
        sourceDocument as VersionDoc,
        imported.attachedTo,
        true,
        false,
        hierarchy,
        fixture.source.lowLevel()
      )
      expect(decision).toMatchObject({ kind: 'skip', mapTo: active._id })
    }
  )

  it('resumes content transfer using the same target document after an interruption', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'Interrupted document', code: 'T2-1' })
    const transfer = jest.spyOn(AttachmentExporter.prototype, 'exportCollaborativeContent')
    const original = transfer.getMockImplementation()
    if (original === undefined) throw new Error('Content transfer implementation is missing')
    let fail = true
    transfer.mockImplementation(async function (this: AttachmentExporter, source, sourceHierarchy) {
      if (source._id === doc.version && fail) {
        fail = false
        throw new Error('Temporary content storage failure')
      }
      await original.call(this, source, sourceHierarchy)
    })
    try {
      const failed = await runExport(fixture, [doc.version])
      expect(failed.success).toBe(false)
      const imported = versionsOf(fixture.target, 'Interrupted document')[0]
      const origin = fixture.target.of(EXPORT_ORIGIN_CLASS).find((entry) => entry.sourceId === doc.version)
      expect(origin).toMatchObject({ targetId: imported._id, completed: false })

      const retried = await runExport(fixture, [doc.version])
      expect(retried.success).toBe(true)
      expect(retried.exportedCount).toBe(1)
      expect(versionsOf(fixture.target, 'Interrupted document').map((entry) => entry._id)).toEqual([imported._id])
      expect(origin.completed).toBe(true)
      expect((await runExport(fixture, [doc.version])).skippedDocuments).toHaveLength(1)
    } finally {
      transfer.mockRestore()
    }
  })

  it('keeps the reserved target ID when document creation fails', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'Retry creation', code: 'T2-1' })
    const addCollection = fixture.target.addCollection.bind(fixture.target)
    let fail = true
    const create = jest.spyOn(fixture.target, 'addCollection').mockImplementation(async (...args) => {
      if (args[0] === ControlledDocument && fail) {
        fail = false
        throw new Error('Temporary document creation failure')
      }
      return await addCollection(...args)
    })
    try {
      expect((await runExport(fixture, [doc.version])).success).toBe(false)
      const origin = fixture.target.of(EXPORT_ORIGIN_CLASS).find((entry) => entry.sourceId === doc.version)
      const reservedId: string = origin.targetId
      expect(fixture.target.byId(reservedId)).toBeUndefined()

      expect((await runExport(fixture, [doc.version])).success).toBe(true)
      expect(versionsOf(fixture.target, 'Retry creation').map((entry) => entry._id)).toEqual([reservedId])
      expect(origin.completed).toBe(true)
      expect(fixture.target.of(DOCUMENTS.ProjectDocument).map((entry) => entry.document)).toContain(reservedId)
    } finally {
      create.mockRestore()
    }
  })

  it.each(['create', 'link'])('resumes a new version after a failure to %s it', async (stage) => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'Versioned document', code: 'T2-1' })
    expect((await runExport(fixture, [doc.version])).success).toBe(true)
    const imported = versionsOf(fixture.target, 'Versioned document')[0]
    const version = generateId()
    addVersion(fixture.source, doc.meta, projectMetaOf(fixture.source, doc.meta), version, {
      title: 'New version',
      code: 'T2-1',
      major: 2,
      minor: 0
    })
    const options: Partial<ExportOptions> = {
      existingDocuments: 'newVersion',
      fieldMappers: { [ControlledDocument]: { state: 'draft' } }
    }
    const addCollection = fixture.target.addCollection.bind(fixture.target)
    let fail = true
    const create = jest.spyOn(fixture.target, 'addCollection').mockImplementation(async (...args) => {
      if (fail && args[0] === (stage === 'create' ? ControlledDocument : DOCUMENTS.ProjectDocument)) {
        fail = false
        throw new Error(`Temporary ${stage} failure`)
      }
      return await addCollection(...args)
    })
    try {
      expect((await runExport(fixture, [version], options)).success).toBe(false)
      const origin = fixture.target.of(EXPORT_ORIGIN_CLASS).find((entry) => entry.sourceId === version)
      expect(origin.completed).toBe(false)
      const result = await runExport(fixture, [version], options)
      expect(result.success).toBe(true)
      expect(result.newVersionCount).toBe(1)
      expect(versionsOf(fixture.target, 'New version')).toHaveLength(1)
      expect(versionsOf(fixture.target, 'New version')[0]).toMatchObject({
        _id: origin.targetId,
        attachedTo: imported.attachedTo,
        major: 1,
        minor: 1
      })
      expect(origin.completed).toBe(true)
      const entries = fixture.target.of(DOCUMENTS.ProjectDocument)
      expect(entries.find((entry) => entry.document === origin.targetId)?.attachedTo).toBe(
        entries.find((entry) => entry.document === imported._id)?.attachedTo
      )
      expect(fixture.target.of(DOCUMENTS.ProjectMeta)).toHaveLength(1)
    } finally {
      create.mockRestore()
    }
  })

  it('imports a shared template only once across exports (BUG 1)', async () => {
    const fixture = createFixture()
    const template = addDocument(fixture.source, { title: 'tmp 2', code: 'TMPL-3' })
    const doc1 = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1', template: template.version })
    const doc2 = addDocument(fixture.source, { title: 'DOC 2', code: 'T2-2', template: template.version })

    await runExport(fixture, [doc1.version])
    await runExport(fixture, [doc2.version])

    const templates = versionsOf(fixture.target, 'tmp 2')
    expect(templates).toHaveLength(1)
    expect(fixture.target.of(DOCUMENTS.DocumentMeta).filter((m) => m.title === 'tmp 2')).toHaveLength(1)
    expect(versionsOf(fixture.target, 'DOC 1')[0].template).toBe(templates[0]._id)
    expect(versionsOf(fixture.target, 'DOC 2')[0].template).toBe(templates[0]._id)
  })

  it('records the origin of every created document', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })

    await runExport(fixture, [doc.version])

    const origins = fixture.target.of(EXPORT_ORIGIN_CLASS)
    const created = versionsOf(fixture.target, 'DOC 1')[0]
    expect(origins).toContainEqual(
      expect.objectContaining({ sourceWorkspace: 'source-ws', sourceId: doc.version, targetId: created._id })
    )
    expect(origins).toContainEqual(expect.objectContaining({ sourceId: doc.meta }))
  })

  it('skips a selected document that was already imported', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })

    await runExport(fixture, [doc.version])
    const result = await runExport(fixture, [doc.version])

    expect(result.exportedCount).toBe(0)
    expect(result.skippedDocuments).toEqual([
      expect.objectContaining({ docId: doc.version, reason: 'alreadyImported' })
    ])
    expect(versionsOf(fixture.target, 'DOC 1')).toHaveLength(1)
  })

  it('skips a newer source version by default', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })
    await runExport(fixture, [doc.version])

    const v11 = generateId()
    addVersion(fixture.source, doc.meta, projectMetaOf(fixture.source, doc.meta), v11, {
      title: 'DOC 1',
      code: 'T2-1',
      major: 1,
      minor: 1
    })
    const result = await runExport(fixture, [v11])

    expect(result.exportedCount).toBe(0)
    expect(result.skippedDocuments[0]).toMatchObject({ docId: v11, reason: 'alreadyImported' })
    expect(versionsOf(fixture.target, 'DOC 1')).toHaveLength(1)
  })

  it('creates a newer source version as a new draft version when asked', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })
    await runExport(fixture, [doc.version], {
      fieldMappers: { [ControlledDocument]: { state: 'draft', major: 1, minor: 0 } }
    })
    // The target approves the imported version and sets up its own team.
    const imported = versionsOf(fixture.target, 'DOC 1')[0]
    Object.assign(imported, { state: 'effective', code: 'T2-7', seqNumber: 7, owner: ALICE, reviewers: [ALICE] })

    const v11 = generateId()
    addVersion(fixture.source, doc.meta, projectMetaOf(fixture.source, doc.meta), v11, {
      title: 'DOC 1 (rev)',
      code: 'T2-1',
      major: 1,
      minor: 1
    })
    const result = await runExport(fixture, [v11], {
      existingDocuments: 'newVersion',
      fieldMappers: { [ControlledDocument]: { state: 'draft', major: 1, minor: 0, reviewers: [] } }
    })

    expect(result.exportedCount).toBe(1)
    expect(result.newVersionCount).toBe(1)
    const created = versionsOf(fixture.target, 'DOC 1 (rev)')[0]
    expect(created).toMatchObject({
      attachedTo: imported.attachedTo,
      code: 'T2-7',
      seqNumber: 7,
      major: 1,
      minor: 1,
      state: 'draft',
      owner: ALICE,
      reviewers: [ALICE]
    })
    // Listed in the tree next to the version it extends, under the same hierarchy entry.
    const entries = fixture.target.of(DOCUMENTS.ProjectDocument)
    const importedEntry = entries.find((e) => e.document === imported._id)
    const createdEntry = entries.find((e) => e.document === created._id)
    expect(createdEntry?.attachedTo).toBe(importedEntry?.attachedTo)
    expect(fixture.target.of(DOCUMENTS.ProjectMeta)).toHaveLength(1)
  })

  it('does not create a new version while a draft is in progress in the target', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })
    await runExport(fixture, [doc.version], { fieldMappers: { [ControlledDocument]: { state: 'draft' } } })

    const v11 = generateId()
    addVersion(fixture.source, doc.meta, projectMetaOf(fixture.source, doc.meta), v11, {
      title: 'DOC 1',
      code: 'T2-1',
      major: 1,
      minor: 1
    })
    const result = await runExport(fixture, [v11], { existingDocuments: 'newVersion' })

    expect(result.exportedCount).toBe(0)
    expect(result.skippedDocuments[0]).toMatchObject({ docId: v11, reason: 'draftInProgress' })
    expect(versionsOf(fixture.target, 'DOC 1')).toHaveLength(1)
  })

  it('creates a new template version when the source template changed', async () => {
    const fixture = createFixture()
    const template = addDocument(fixture.source, { title: 'tmp 2', code: 'TMPL-3' })
    const doc1 = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1', template: template.version })
    await runExport(fixture, [doc1.version])
    const importedTemplate = versionsOf(fixture.target, 'tmp 2')[0]
    Object.assign(importedTemplate, { state: 'effective', code: 'TMPL-11' })

    const template11 = generateId()
    addVersion(fixture.source, template.meta, projectMetaOf(fixture.source, template.meta), template11, {
      title: 'tmp 2',
      code: 'TMPL-3',
      major: 1,
      minor: 1
    })
    const doc2 = addDocument(fixture.source, { title: 'DOC 2', code: 'T2-2', template: template11 })
    await runExport(fixture, [doc2.version])

    const templates = versionsOf(fixture.target, 'tmp 2')
    expect(templates).toHaveLength(2)
    const newTemplate = templates.find((t) => t._id !== importedTemplate._id)
    expect(newTemplate).toMatchObject({ attachedTo: importedTemplate.attachedTo, code: 'TMPL-11', major: 1, minor: 1 })
    // Each document references the version it references in the source.
    expect(versionsOf(fixture.target, 'DOC 1')[0].template).toBe(importedTemplate._id)
    expect(versionsOf(fixture.target, 'DOC 2')[0].template).toBe(newTemplate._id)
  })

  it('does not re-create an older template version than the one imported', async () => {
    const fixture = createFixture()
    const template = addDocument(fixture.source, { title: 'tmp 2', code: 'TMPL-3' })
    const template11 = generateId()
    addVersion(fixture.source, template.meta, projectMetaOf(fixture.source, template.meta), template11, {
      title: 'tmp 2',
      code: 'TMPL-3',
      major: 1,
      minor: 1
    })
    const doc2 = addDocument(fixture.source, { title: 'DOC 2', code: 'T2-2', template: template11 })
    await runExport(fixture, [doc2.version])

    const doc1 = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1', template: template.version })
    await runExport(fixture, [doc1.version])

    const templates = versionsOf(fixture.target, 'tmp 2')
    expect(templates).toHaveLength(1)
    expect(versionsOf(fixture.target, 'DOC 1')[0].template).toBe(templates[0]._id)
  })

  it('imports again a template that was made obsolete in the target', async () => {
    const fixture = createFixture()
    const template = addDocument(fixture.source, { title: 'tmp 2', code: 'TMPL-3' })
    const doc1 = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1', template: template.version })
    await runExport(fixture, [doc1.version])
    versionsOf(fixture.target, 'tmp 2')[0].state = 'obsolete'

    const doc2 = addDocument(fixture.source, { title: 'DOC 2', code: 'T2-2', template: template.version })
    await runExport(fixture, [doc2.version])

    const templates = versionsOf(fixture.target, 'tmp 2')
    expect(templates).toHaveLength(2)
    const fresh = templates.find((t) => t.state !== 'obsolete')
    expect(fresh.attachedTo).not.toBe(templates.find((t) => t.state === 'obsolete').attachedTo)
    expect(versionsOf(fixture.target, 'DOC 2')[0].template).toBe(fresh._id)
    // The re-imported template is listed under a hierarchy entry of its own DocumentMeta.
    expect(fixture.target.of(DOCUMENTS.ProjectMeta).some((pm) => pm.meta === fresh.attachedTo)).toBe(true)
  })

  it('imports again a selected document that was deleted in the target', async () => {
    const fixture = createFixture()
    const doc = addDocument(fixture.source, { title: 'DOC 1', code: 'T2-1' })
    await runExport(fixture, [doc.version])
    versionsOf(fixture.target, 'DOC 1')[0].state = 'deleted'

    const result = await runExport(fixture, [doc.version])

    expect(result.exportedCount).toBe(1)
    expect(versionsOf(fixture.target, 'DOC 1')).toHaveLength(2)
  })

  it('exports the tree entry of folders and reuses them (BUG 3)', async () => {
    const fixture = createFixture()
    const { source } = fixture
    const folderMeta = generateId()
    const folderProjectMeta = generateId()
    source.add({ _id: folderMeta, _class: DOCUMENTS.DocumentMeta, space: SOURCE_SPACE, title: 'usability' })
    source.add({ _id: folderProjectMeta, _class: DOCUMENTS.ProjectMeta, space: SOURCE_SPACE, meta: folderMeta })
    source.add({
      _id: generateId(),
      _class: DOCUMENTS.ProjectDocument,
      space: SOURCE_SPACE,
      attachedTo: folderProjectMeta,
      attachedToClass: DOCUMENTS.ProjectMeta,
      collection: 'documents',
      document: DOCUMENTS.Folder
    })
    const doc1 = addDocument(source, { title: 'DOC 1', code: 'T3-1' })
    const doc2 = addDocument(source, { title: 'DOC 2', code: 'T3-2' })
    for (const meta of [doc1.meta, doc2.meta]) {
      source.docs.find((d) => d._class === DOCUMENTS.ProjectMeta && d.meta === meta).parent = folderMeta
    }

    await runExport(fixture, [doc1.version])
    await runExport(fixture, [doc2.version])

    const { target } = fixture
    const folders = target.of(DOCUMENTS.DocumentMeta).filter((m) => m.title === 'usability')
    expect(folders).toHaveLength(1)
    const folderEntry = target.of(DOCUMENTS.ProjectMeta).find((pm) => pm.meta === folders[0]._id)
    expect(
      target
        .of(DOCUMENTS.ProjectDocument)
        .filter((e) => e.attachedTo === folderEntry._id && e.document === DOCUMENTS.Folder)
    ).toHaveLength(1)
    for (const title of ['DOC 1', 'DOC 2']) {
      const meta = versionsOf(target, title)[0].attachedTo
      expect(target.of(DOCUMENTS.ProjectMeta).find((pm) => pm.meta === meta)?.parent).toBe(folders[0]._id)
    }
  })
})
