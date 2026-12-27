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

import { yDocToBuffer } from '@hcengineering/collaboration'
import { MeasureMetricsContext, type WorkspaceIds } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { jsonToYDoc } from '@hcengineering/text-ydoc'
import { printContentAttrsReport, scanContentAttributes, workspaceIdsFromUuid } from './content-attrs'

function tableDoc (...aligns: string[]): ReturnType<typeof jsonToYDoc> {
  const cells = aligns.map((textAlign) => ({
    type: 'tableCell',
    attrs: { textAlign },
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }]
  }))
  return jsonToYDoc(
    { type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: cells }] }] } as any,
    'content'
  )
}

function fakeStorage (blobs: Record<string, { contentType: string, data: Buffer }>): StorageAdapter {
  const ids = Object.keys(blobs)
  const storage: Partial<StorageAdapter> = {
    listStream: async () => {
      let sent = false
      return {
        next: async () => {
          if (sent) return []
          sent = true
          return ids.map((_id) => ({ _id, contentType: blobs[_id].contentType, size: blobs[_id].data.length }) as any)
        },
        close: async () => {}
      }
    },
    stat: async (_ctx, _ws, id) =>
      blobs[id] === undefined ? undefined : ({ _id: id, contentType: blobs[id].contentType } as any),
    read: async (_ctx, _ws, id) => [blobs[id].data]
  }
  return storage as StorageAdapter
}

const ctx = new MeasureMetricsContext('test', {})
const wsIds = { uuid: 'ws' } as unknown as WorkspaceIds

describe('scanContentAttributes', () => {
  it('reports documents with invalid attributes without changing storage', async () => {
    const legacy = yDocToBuffer(tableDoc('start', 'justify', 'end'))
    const valid = yDocToBuffer(tableDoc('left'))
    const blobs = {
      'legacy.ydoc': { contentType: 'application/ydoc', data: legacy },
      'valid.ydoc': { contentType: 'application/ydoc', data: valid },
      'image.png': { contentType: 'image/png', data: Buffer.from('png') }
    }
    const storage = fakeStorage(blobs)
    const put = jest.fn()
    ;(storage as any).put = put

    const report = await scanContentAttributes(ctx, storage, wsIds)

    expect(report.scanned).toBe(2)
    expect(report.failed).toBe(0)
    expect(report.documents.map((document) => [document.blobId, document.field, document.fixes.length])).toEqual([
      ['legacy.ydoc', 'content', 2]
    ])
    expect(report.summary).toEqual({
      'tableCell.textAlign: "start" -> null': 1,
      'tableCell.textAlign: "end" -> "right"': 1
    })
    expect(put).not.toHaveBeenCalled()
    expect(blobs['legacy.ydoc'].data).toBe(legacy)
  })

  it('counts unreadable documents and respects the limit', async () => {
    const storage = fakeStorage({
      'broken.ydoc': { contentType: 'application/ydoc', data: Buffer.from('not a ydoc') },
      'a.ydoc': { contentType: 'application/ydoc', data: yDocToBuffer(tableDoc('start')) },
      'b.ydoc': { contentType: 'application/ydoc', data: yDocToBuffer(tableDoc('start')) }
    })
    jest.spyOn(ctx, 'warn').mockImplementation(() => {})

    const report = await scanContentAttributes(ctx, storage, wsIds, { limit: 2 })

    expect(report.scanned).toBe(2)
    expect(report.failed).toBe(1)
    expect(report.documents.map((document) => document.blobId)).toEqual(['a.ydoc'])
  })
})

describe('printContentAttrsReport', () => {
  it('prints the position of every value only in verbose mode', async () => {
    const storage = fakeStorage({
      'legacy.ydoc': { contentType: 'application/ydoc', data: yDocToBuffer(tableDoc('start', 'left', 'end')) }
    })
    const report = await scanContentAttributes(ctx, storage, wsIds)
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      printContentAttrsReport(report, 10)
      const brief = log.mock.calls.map(([line]) => String(line))
      log.mockClear()
      printContentAttrsReport(report, 10, true)
      const verbose = log.mock.calls.map(([line]) => String(line))

      expect(brief.some((line) => line.includes('tableCell['))).toBe(false)
      expect(verbose.filter((line) => line.includes('tableCell['))).toEqual([
        '      table[0]/tableRow[0]/tableCell[0]  tableCell.textAlign: "start" -> null',
        '      table[0]/tableRow[0]/tableCell[2]  tableCell.textAlign: "end" -> "right"'
      ])
    } finally {
      log.mockRestore()
    }
  })
})

describe('workspaceIdsFromUuid', () => {
  const uuid = '13680cd0-b84c-48df-bc0b-6d1d1f0ced45'

  it('builds storage ids from the uuid and the optional legacy id', () => {
    expect(workspaceIdsFromUuid(uuid)).toEqual({ uuid, dataId: undefined, url: '' })
    expect(workspaceIdsFromUuid(uuid.toUpperCase(), 'w-legacy')).toEqual({ uuid, dataId: 'w-legacy', url: '' })
  })

  it('rejects anything that is not a uuid', () => {
    for (const value of ['', 'test', uuid.slice(1), `${uuid}0`]) {
      expect(() => workspaceIdsFromUuid(value)).toThrow('not a workspace UUID')
    }
  })
})
