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

import { loadCollabYdoc } from '@hcengineering/collaboration'
import type { MeasureContext, WorkspaceDataId, WorkspaceIds, WorkspaceUuid } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { type AttrFix, describeAttrFix, summarizeAttrFixes } from '@hcengineering/text'
import { sanitizeYFragment } from '@hcengineering/text-ydoc'

export interface ContentAttrsDocument {
  blobId: string
  field: string
  fixes: AttrFix[]
}

export interface ContentAttrsReport {
  scanned: number
  failed: number
  documents: ContentAttrsDocument[]
  summary: Record<string, number>
}

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Storage ids of a workspace without looking it up in the account database. */
export function workspaceIdsFromUuid (uuid: string, dataId?: string): WorkspaceIds {
  // A mistyped id would look like an empty workspace with nothing to report.
  if (!UUID_RE.test(uuid)) throw new Error(`not a workspace UUID: ${uuid}`)
  return { uuid: uuid.toLowerCase() as WorkspaceUuid, dataId: dataId as WorkspaceDataId | undefined, url: '' }
}

/**
 * Read-only: lists collaborative documents whose stored attribute values the editor schema rejects,
 * i.e. documents that may open read-only, and what the collaborator would repair on load.
 * Values marked `unresolved` (anything but enum attributes) are not repaired.
 */
export async function scanContentAttributes (
  ctx: MeasureContext,
  storage: StorageAdapter,
  wsIds: WorkspaceIds,
  options: { limit?: number } = {}
): Promise<ContentAttrsReport> {
  const report: ContentAttrsReport = { scanned: 0, failed: 0, documents: [], summary: {} }
  const limit = options.limit ?? 0
  const iterator = await storage.listStream(ctx, wsIds)
  try {
    let done = false
    while (!done) {
      const batch = await iterator.next()
      if (batch.length === 0) break
      for (const blob of batch) {
        if (blob.contentType?.includes('application/ydoc') !== true) continue
        if (limit > 0 && report.scanned >= limit) {
          done = true
          break
        }
        report.scanned++
        try {
          const ydoc = await loadCollabYdoc(ctx, storage, wsIds, blob._id)
          if (ydoc === undefined) continue
          try {
            for (const field of ydoc.share.keys()) {
              const fixes = sanitizeYFragment(ydoc.getXmlFragment(field), { dryRun: true })
              if (fixes.length > 0) report.documents.push({ blobId: blob._id, field, fixes })
            }
          } finally {
            ydoc.destroy()
          }
        } catch (err: any) {
          report.failed++
          ctx.warn('failed to scan document', { blobId: blob._id, error: err?.message ?? String(err) })
        }
      }
    }
  } finally {
    await iterator.close()
  }
  report.summary = summarizeAttrFixes(report.documents.flatMap((document) => document.fixes))
  return report
}

export function printContentAttrsReport (report: ContentAttrsReport, maxDocuments: number, verbose = false): void {
  console.log(`scanned documents: ${report.scanned}`)
  if (report.scanned === 0) {
    console.warn('no collaborative documents found: check the workspace id and STORAGE_CONFIG')
  }
  console.log(`failed to read: ${report.failed}`)
  console.log(`documents with invalid attributes: ${report.documents.length}`)
  const unresolved = report.documents.filter((document) => document.fixes.some((fix) => !fix.resolved)).length
  console.log(`documents with values that are reported only, not repaired ("unresolved"): ${unresolved}`)

  const entries = Object.entries(report.summary).sort((a, b) => b[1] - a[1])
  if (entries.length > 0) {
    console.log('\nvalues (node.attribute: stored -> repaired = count):')
    for (const [key, count] of entries) console.log(`  ${key} = ${count}`)
  }

  if (report.documents.length > 0 && maxDocuments > 0) {
    console.log('\ndocuments:')
    for (const document of report.documents.slice(0, maxDocuments)) {
      console.log(`  ${document.blobId} [${document.field}]`)
      for (const [key, count] of Object.entries(summarizeAttrFixes(document.fixes))) {
        console.log(`    ${key} = ${count}`)
      }
      if (verbose) {
        for (const fix of document.fixes) console.log(`      ${fix.path}  ${describeAttrFix(fix)}`)
      }
    }
    if (report.documents.length > maxDocuments) {
      console.log(`  ... and ${report.documents.length - maxDocuments} more (use --list to show more)`)
    }
  }
}
