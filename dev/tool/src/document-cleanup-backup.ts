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
import { link, open, unlink } from 'fs/promises'
import { dirname } from 'path'
import attachment from '@hcengineering/attachment'
import core, {
  ClassifierKind,
  makeCollabId,
  makeCollabYdocId,
  type ArrOf,
  type Class,
  type Doc,
  type Hierarchy,
  type MeasureContext,
  type Ref,
  type RefTo,
  type WorkspaceIds
} from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import type { DocumentCleanupPlan } from './document-cleanup-plan'

export interface CleanupBackupBlob {
  id: string
  required: boolean
}

/** Include referenced files and the mutable collaborative blobs removed by normal deletion triggers. */
export function collectCleanupBackupBlobs (plan: DocumentCleanupPlan, hierarchy: Hierarchy): CleanupBackupBlob[] {
  const blobs = new Map<string, boolean>()
  const add = (id: unknown, required: boolean): void => {
    if (typeof id === 'string' && id !== '') blobs.set(id, required || blobs.get(id) === true)
  }
  for (const { document } of plan.removals) {
    if (hierarchy.isDerived(document._class, attachment.class.Attachment)) add(Reflect.get(document, 'file'), true)
    const classes = [
      document._class,
      ...Object.keys(document)
        .filter((key) => hierarchy.findClass(key as Ref<Class<Doc>>)?.kind === ClassifierKind.MIXIN)
        .map((key) => key as Ref<Class<Doc>>)
    ]
    for (const _class of classes) {
      const view = _class === document._class ? document : hierarchy.as(document, _class)
      for (const [field, attribute] of hierarchy.getAllAttributes(_class)) {
        const type =
          attribute.type._class === core.class.ArrOf ? (attribute.type as ArrOf<Ref<Doc>>).of : attribute.type
        const value: unknown = Reflect.get(view, field)
        if (type._class === core.class.RefTo && (type as RefTo<Doc>).to === core.class.Blob) {
          for (const id of Array.isArray(value) ? value : [value]) add(id, true)
        }
        if (hierarchy.isDerived(type._class, core.class.TypeCollaborativeDoc)) {
          add(value, true)
          // A document may never have had an active collaborative editing session.
          add(makeCollabYdocId(makeCollabId(document._class, document._id, field)), false)
        }
      }
    }
  }
  return [...blobs].sort(([a], [b]) => a.localeCompare(b)).map(([id, required]) => ({ id, required }))
}

/**
 * Write a streaming JSONL archive before deletion. Existing archives are never overwritten.
 * Every base64 chunk is encoded independently; decode each chunk before concatenating bytes.
 * Only a fully written, fsynced archive with a completion footer is published at the requested path.
 */
export async function writeDocumentCleanupBackup (
  path: string,
  plan: DocumentCleanupPlan,
  hierarchy: Hierarchy,
  storage: Pick<StorageAdapter, 'stat' | 'get'>,
  ctx: MeasureContext,
  workspace: WorkspaceIds,
  resetSequences: boolean,
  renumber: boolean = false
): Promise<void> {
  if (workspace.uuid !== plan.workspaceUuid) throw new Error('Backup belongs to a different workspace')
  const partial = `${path}.partial`
  const file = await open(partial, 'wx', 0o600)
  const write = async (value: unknown): Promise<void> => {
    await file.writeFile(`${JSON.stringify(value)}\n`)
  }
  try {
    const blobs = collectCleanupBackupBlobs(plan, hierarchy)
    // The plan holds the renamed documents and metadata as they were before renumbering.
    await write({ kind: 'cleanup-backup', formatVersion: 2, workspace, resetSequences, renumber, plan, blobs })
    for (const blob of blobs) {
      const metadata = await storage.stat(ctx, workspace, blob.id)
      if (metadata === undefined) {
        if (blob.required) throw new Error(`Cannot back up missing blob ${blob.id}`)
        await write({ kind: 'blob-missing', id: blob.id })
        continue
      }
      await write({ kind: 'blob-start', id: blob.id, metadata })
      const stream = await storage.get(ctx, workspace, blob.id)
      const digest = createHash('sha256')
      let size = 0
      try {
        for await (const raw of stream) {
          const value: unknown = raw
          if (!(value instanceof Uint8Array)) throw new Error(`Unexpected storage stream data for ${blob.id}`)
          const chunk = Buffer.from(value)
          size += chunk.length
          digest.update(chunk)
          await write({ kind: 'blob-chunk', id: blob.id, data: chunk.toString('base64') })
        }
      } finally {
        stream.destroy()
      }
      if (size !== metadata.size) throw new Error(`Blob size changed during backup: ${blob.id}`)
      await write({ kind: 'blob-end', id: blob.id, size, sha256: digest.digest('hex') })
    }
    await write({ kind: 'complete', digest: plan.digest, records: plan.removals.length, blobs: blobs.length })
    await file.sync()
  } finally {
    await file.close()
  }
  // link() atomically publishes without replacing an earlier backup; failed archives stay as .partial.
  await link(partial, path)
  const directory = await open(dirname(path), 'r')
  try {
    await directory.sync()
  } finally {
    await directory.close()
  }
  await unlink(partial)
}
