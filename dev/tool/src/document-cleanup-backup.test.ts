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

import { createHash } from 'crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable } from 'stream'
import core, {
  MeasureMetricsContext,
  type AnyAttribute,
  type Blob,
  type Doc,
  type Hierarchy,
  type PersonId,
  type Ref,
  type RefTo,
  type Type,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import attachment from '@hcengineering/attachment'
import { getEmbeddedLabel } from '@hcengineering/platform'
import type { StorageAdapter } from '@hcengineering/server-core'
import { analyzeDocumentCleanup, parseDocumentCleanupSelection } from './document-cleanup'
import { collectCleanupBackupBlobs, writeDocumentCleanupBackup } from './document-cleanup-backup'
import type { DocumentCleanupPlan } from './document-cleanup-plan'
import { documentFixture, snapshotFixture } from './document-cleanup.test-utils'

const WORKSPACE: WorkspaceIds = { uuid: 'workspace-one' as WorkspaceUuid, url: 'workspace' }
const ctx = new MeasureMetricsContext('cleanup-test', {})

function attribute (type: Type<unknown>): AnyAttribute {
  const result: Partial<AnyAttribute> = { type }
  return result as AnyAttribute
}

function hierarchy (): Hierarchy {
  const file: RefTo<Blob> = { _class: core.class.RefTo, to: core.class.Blob, label: getEmbeddedLabel('File') }
  const content: Type<unknown> = { _class: core.class.TypeCollaborativeDoc, label: getEmbeddedLabel('Content') }
  const attributes = new Map<string, Map<string, AnyAttribute>>([
    [documentFixture(2)._class, new Map([['content', attribute(content)]])],
    [attachment.class.Attachment, new Map([['file', attribute(file)]])]
  ])
  const result: Partial<Hierarchy> = {
    isDerived: (_class, base) => _class === base,
    findClass: () => undefined,
    getAllAttributes: (_class) => attributes.get(_class) ?? new Map()
  }
  return result as Hierarchy
}

function planFixture (): DocumentCleanupPlan {
  const document = documentFixture(2, { content: 'content-file' as Ref<Blob> })
  const file: Doc = {
    _id: 'attachment-one' as Ref<Doc>,
    _class: attachment.class.Attachment,
    space: core.space.Workspace,
    modifiedOn: 1,
    modifiedBy: 'test-user' as PersonId
  }
  Object.assign(file, { file: 'attachment-file' })
  const selection = parseDocumentCleanupSelection('SOP-2')
  const plan: DocumentCleanupPlan = {
    formatVersion: 2,
    workspaceUuid: WORKSPACE.uuid,
    generatedAt: '2026-12-04T00:00:00.000Z',
    selection,
    report: analyzeDocumentCleanup(snapshotFixture([document], 2), selection),
    removals: [
      { document, reason: 'selected' },
      { document: file, reason: 'attachment' }
    ],
    counterResets: [],
    templateResets: [],
    renumbering: { documents: [], metas: [], counterResets: [], templateResets: [] },
    attachmentFilesRemovedByTriggers: ['attachment-file'],
    snapshotHash: 'snapshot',
    digest: 'digest'
  }
  return plan
}

function storageFixture (
  missing?: string,
  readError = false,
  sizeMismatch = false
): Pick<StorageAdapter, 'stat' | 'get'> {
  const storage: Pick<StorageAdapter, 'stat' | 'get'> = {
    stat: async (_ctx, _workspace, id) => {
      if (id === missing || id.includes('%')) return undefined
      const metadata: Blob = {
        _id: id as Ref<Blob>,
        _class: core.class.Blob,
        space: core.space.Workspace,
        modifiedOn: 1,
        modifiedBy: 'test-user' as PersonId,
        provider: 'test',
        contentType: 'application/octet-stream',
        etag: 'etag',
        version: null,
        size: sizeMismatch ? 4 : 3
      }
      return metadata
    },
    get: async () => {
      if (readError) throw new Error('Storage unavailable')
      // Separate chunks exercise independent base64 padding and exact binary preservation.
      return Readable.from([Buffer.from([0xff]), Buffer.from([0, 0x80])])
    }
  }
  return storage
}

describe('Document cleanup backup', () => {
  let directory: string
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'cleanup-backup-'))
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('finds referenced content, attachments and optional collaborative state without duplicates', () => {
    const plan = planFixture()
    plan.removals.push(plan.removals[1])
    expect(collectCleanupBackupBlobs(plan, hierarchy())).toEqual([
      { id: 'attachment-file', required: true },
      { id: 'content-file', required: true },
      { id: 'document-2%content', required: false }
    ])
  })

  it('archives the original records, blob metadata, exact bytes and checksums before publishing', async () => {
    const path = join(directory, 'backup.jsonl')
    const plan = planFixture()
    await writeDocumentCleanupBackup(path, plan, hierarchy(), storageFixture(), ctx, WORKSPACE, true)
    const lines: Array<Record<string, unknown>> = (await readFile(path, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(lines[0]).toMatchObject({ kind: 'cleanup-backup', plan, resetSequences: true, workspace: WORKSPACE })
    for (const id of ['content-file', 'attachment-file']) {
      const chunks = lines.filter((line) => line.kind === 'blob-chunk' && line.id === id)
      const bytes = Buffer.concat(chunks.map((line) => Buffer.from(String(line.data), 'base64')))
      expect(bytes).toEqual(Buffer.from([0xff, 0, 0x80]))
      expect(lines.find((line) => line.kind === 'blob-end' && line.id === id)).toMatchObject({
        size: 3,
        sha256: createHash('sha256').update(bytes).digest('hex')
      })
    }
    expect(lines).toContainEqual({ kind: 'blob-missing', id: 'document-2%content' })
    expect(lines[lines.length - 1]).toEqual({ kind: 'complete', digest: plan.digest, records: 2, blobs: 3 })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    await expect(stat(`${path}.partial`)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each(['missing', 'read-error', 'size-mismatch'])(
    'does not publish an incomplete backup after %s',
    async (failure) => {
      const path = join(directory, 'backup.jsonl')
      const storage = storageFixture(
        failure === 'missing' ? 'attachment-file' : undefined,
        failure === 'read-error',
        failure === 'size-mismatch'
      )
      await expect(
        writeDocumentCleanupBackup(path, planFixture(), hierarchy(), storage, ctx, WORKSPACE, false)
      ).rejects.toThrow()
      await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
      expect((await readFile(`${path}.partial`, 'utf8')).includes('"kind":"complete"')).toBe(false)
    }
  )

  it('never overwrites an existing archive', async () => {
    const path = join(directory, 'backup.jsonl')
    await writeFile(path, 'existing backup')
    await expect(
      writeDocumentCleanupBackup(path, planFixture(), hierarchy(), storageFixture(), ctx, WORKSPACE, false)
    ).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(path, 'utf8')).toBe('existing backup')
  })
})
