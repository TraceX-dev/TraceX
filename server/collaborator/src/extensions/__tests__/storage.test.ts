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

import { MeasureMetricsContext } from '@hcengineering/core'
import type { WorkspaceIds } from '@hcengineering/core'
import { jsonToYDoc } from '@hcengineering/text-ydoc'
import type { onChangePayload, onLoadDocumentPayload, onStoreDocumentPayload } from '@hocuspocus/server'
import { Document } from '@hocuspocus/server'
import type { Transformer } from '@hocuspocus/transformer'
import { applyUpdate, Doc as YDoc, encodeStateAsUpdate, type XmlElement as YXmlElement } from 'yjs'
import type { Context, withContext } from '../../context'
import type { CollabStorageAdapter } from '../../storage/adapter'
import { StorageExtension } from '../storage'

const documentName = 'workspace|class|document|content'

const context: Context = {
  connectionId: 'connection',
  wsIds: { uuid: 'ws' } as unknown as WorkspaceIds,
  clientFactory: async () => {
    throw new Error('Unused fixture client')
  }
}

function legacyDoc (...aligns: string[]): YDoc {
  const cells = aligns.map((textAlign) => ({
    type: 'tableCell',
    attrs: { colspan: 1, rowspan: 1, textAlign },
    content: [{ type: 'paragraph', content: [{ type: 'text', text: textAlign }] }]
  }))
  return jsonToYDoc(
    { type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: cells }] }] } as any,
    'content'
  )
}

function cellAligns (ydoc: YDoc): unknown[] {
  const row = (ydoc.getXmlFragment('content').get(0) as YXmlElement).get(0) as YXmlElement
  return row.toArray().map((cell) => (cell as YXmlElement).getAttribute('textAlign'))
}

function setup (stored: () => YDoc | undefined): {
  extension: StorageExtension
  ctx: MeasureMetricsContext
  saveDocument: jest.Mock
  load: () => Promise<YDoc | undefined>
} {
  const ctx = new MeasureMetricsContext('test', {})
  const saveDocument = jest.fn(async () => ({}))
  const adapter: CollabStorageAdapter = { loadDocument: async () => stored(), saveDocument }
  const transformer: Partial<Transformer> = { fromYdoc: () => ({}) }
  const extension = new StorageExtension({ ctx, adapter, transformer: transformer as Transformer })
  const load = async (): Promise<YDoc | undefined> =>
    await extension.onLoadDocument({ context, documentName } as unknown as withContext<onLoadDocumentPayload>)
  return { extension, ctx, saveDocument, load }
}

describe('StorageExtension content repair on load', () => {
  it('repairs attribute values the editor rejects and logs them', async () => {
    const { extension, ctx, load } = setup(() => legacyDoc('start', 'end', 'justify'))
    const info = jest.spyOn(ctx, 'info')
    try {
      const ydoc = await load()
      expect(cellAligns(ydoc as YDoc)).toEqual([undefined, 'right', 'justify'])
      expect(info).toHaveBeenCalledWith('sanitized document content', {
        documentName,
        workspace: 'ws',
        fixes: { 'tableCell.textAlign: "start" -> null': 1, 'tableCell.textAlign: "end" -> "right"': 1 },
        unresolved: 0
      })
    } finally {
      await extension.onDestroy()
    }
  })

  it('repairs on every load but reports a document once', async () => {
    const { extension, ctx, load } = setup(() => legacyDoc('start'))
    const info = jest.spyOn(ctx, 'info')
    try {
      expect(cellAligns((await load()) as YDoc)).toEqual([undefined])
      expect(cellAligns((await load()) as YDoc)).toEqual([undefined])
      expect(info.mock.calls.filter(([message]) => message === 'sanitized document content')).toHaveLength(1)
    } finally {
      await extension.onDestroy()
    }
  })

  it('does not touch or log a valid document', async () => {
    const valid = legacyDoc('left', 'justify')
    const before = encodeStateAsUpdate(valid)
    const { extension, ctx, load } = setup(() => valid)
    const info = jest.spyOn(ctx, 'info')
    try {
      await load()
      expect(encodeStateAsUpdate(valid)).toEqual(before)
      expect(info).not.toHaveBeenCalledWith('sanitized document content', expect.anything())
    } finally {
      await extension.onDestroy()
    }
  })

  it('does not persist the repair until someone edits the document', async () => {
    const { extension, saveDocument, load } = setup(() => legacyDoc('start'))
    const document = new Document(documentName)
    try {
      applyUpdate(document, encodeStateAsUpdate((await load()) as YDoc))
      document.isLoading = false
      const store = { context, document, documentName } as unknown as withContext<onStoreDocumentPayload>

      await extension.onStoreDocument(store)
      expect(saveDocument).not.toHaveBeenCalled()

      await extension.onChange({ context, document, documentName } as unknown as withContext<onChangePayload>)
      await extension.onStoreDocument(store)
      expect(saveDocument).toHaveBeenCalledTimes(1)
      expect(cellAligns(document)).toEqual([undefined])
    } finally {
      await extension.onDestroy()
      document.destroy()
    }
  })

  it('still loads the document when it cannot be repaired', async () => {
    const { extension, ctx, load } = setup(() => {
      const ydoc = new YDoc()
      ydoc.getMap('content').set('not', 'a fragment')
      return ydoc
    })
    const error = jest.spyOn(ctx, 'error').mockImplementation(() => {})
    try {
      await expect(load()).resolves.toBeDefined()
      expect(error).toHaveBeenCalledWith('failed to sanitize document content', expect.anything())
    } finally {
      await extension.onDestroy()
    }
  })

  it('ignores documents without the field and missing documents', async () => {
    const other = jsonToYDoc({ type: 'doc', content: [] } as any, 'other')
    const first = setup(() => other)
    const second = setup(() => undefined)
    try {
      await expect(first.load()).resolves.toBe(other)
      await expect(second.load()).resolves.toBeUndefined()
    } finally {
      await first.extension.onDestroy()
      await second.extension.onDestroy()
    }
  })
})
