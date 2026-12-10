//
// Copyright © 2025 Hardcore Engineering Inc.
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
import { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable } from 'stream'

import { DocProvider } from '../providers/doc'
import { type TemporaryDir } from '../tempdir'
import { docToPdf } from '../utils/libreoffice'

jest.mock('../utils/libreoffice', () => ({ docToPdf: jest.fn() }))
jest.mock('../utils/pdf', () => ({ pdfToImage: jest.fn(async (_ctx: unknown, pdfFile: string) => pdfFile + '.png') }))
jest.mock('../metadata', () => ({ getImageMetadata: jest.fn(async () => ({ width: 100, height: 200 })) }))

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const workspace = 'workspace' as WorkspaceUuid

interface Conversion {
  docFile: string
  options: { timeoutMs?: number }
  resolve: () => void
  reject: (err: Error) => void
}

async function flush (): Promise<void> {
  // lets pending stream pipelines and promise chains settle
  await new Promise((resolve) => setTimeout(resolve, 50))
}

describe('DocProvider', () => {
  const ctx = new MeasureMetricsContext('test', {})
  const mockDocToPdf = docToPdf as jest.MockedFunction<typeof docToPdf>

  let conversions: Conversion[]
  let storage: { get: jest.Mock }
  let tempDir: { tmpFile: jest.Mock, rm: jest.Mock }
  let counter: number
  let dir: string

  const tmp = (name: string): string => join(dir, name)

  function createProvider (options?: { concurrency?: number, timeoutMs?: number }): DocProvider {
    return new DocProvider(storage as unknown as StorageAdapter, tempDir as unknown as TemporaryDir, options)
  }

  beforeEach(() => {
    conversions = []
    counter = 0
    dir = mkdtempSync(join(tmpdir(), 'doc-provider-test-'))
    storage = { get: jest.fn(async () => Readable.from([Buffer.from('content')])) }
    tempDir = { tmpFile: jest.fn(() => tmp(`tmp-${counter++}`)), rm: jest.fn() }

    mockDocToPdf.mockReset()
    mockDocToPdf.mockImplementation(async (_ctx, docFile, options = {}) => {
      await new Promise<void>((resolve, reject) => {
        conversions.push({ docFile, options, resolve, reject })
      })
      return docFile.replace(/\.[^.]+$/, '.pdf')
    })
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('should limit itself', () => {
    expect(createProvider().selfLimited).toBe(true)
  })

  it('should convert document to png', async () => {
    const provider = createProvider()

    const promise = provider.image(ctx, workspace, 'blob', XLSX)
    await flush()
    expect(conversions).toHaveLength(1)
    expect(conversions[0].docFile).toBe(tmp('tmp-0.xlsx'))
    conversions[0].resolve()

    await expect(promise).resolves.toEqual({ mimeType: 'image/png', filePath: tmp('tmp-0.pdf.png') })
    // intermediate files are scheduled for removal, the result is not
    expect(tempDir.rm).toHaveBeenCalledWith(tmp('tmp-0.xlsx'), tmp('tmp-0.pdf'))
    expect(tempDir.rm.mock.calls.flat()).not.toContain(tmp('tmp-0.pdf.png'))
  })

  it('should pass conversion timeout to LibreOffice', async () => {
    const provider = createProvider({ timeoutMs: 1234 })

    const promise = provider.image(ctx, workspace, 'blob', XLSX)
    await flush()
    expect(conversions[0].options).toEqual({ timeoutMs: 1234 })
    conversions[0].resolve()
    await promise
  })

  it('should not run more conversions than allowed', async () => {
    const provider = createProvider({ concurrency: 2 })

    const promises = [1, 2, 3, 4, 5].map((i) => provider.image(ctx, workspace, `blob-${i}`, XLSX))
    await flush()

    expect(conversions).toHaveLength(2)
    // queued documents are not even downloaded
    expect(storage.get).toHaveBeenCalledTimes(2)

    conversions[0].resolve()
    await flush()
    expect(conversions).toHaveLength(3)
    expect(storage.get).toHaveBeenCalledTimes(3)

    while (conversions.length < 5) {
      conversions.forEach((it) => {
        it.resolve()
      })
      await flush()
    }
    conversions.forEach((it) => {
      it.resolve()
    })

    await expect(Promise.all(promises)).resolves.toHaveLength(5)
  })

  it('should release the slot when conversion fails', async () => {
    const provider = createProvider({ concurrency: 1 })

    const failed = provider.image(ctx, workspace, 'blob-1', XLSX)
    const next = provider.image(ctx, workspace, 'blob-2', XLSX)
    await flush()
    expect(conversions).toHaveLength(1)

    conversions[0].reject(new Error('LibreOffice timed out'))
    await expect(failed).rejects.toThrow('LibreOffice timed out')
    // all temporary files of the failed conversion are scheduled for removal
    expect(tempDir.rm.mock.calls.flat()).toEqual(
      expect.arrayContaining([tmp('tmp-0.xlsx'), tmp('tmp-0.pdf'), tmp('tmp-0.png')])
    )

    await flush()
    expect(conversions).toHaveLength(2)
    conversions[1].resolve()
    await expect(next).resolves.toMatchObject({ mimeType: 'image/png' })
  })

  it('should limit metadata requests as well', async () => {
    const provider = createProvider({ concurrency: 1 })

    const image = provider.image(ctx, workspace, 'blob-1', XLSX)
    const metadata = provider.metadata(ctx, workspace, 'blob-2', XLSX)
    await flush()
    expect(conversions).toHaveLength(1)

    conversions[0].resolve()
    await image
    await flush()
    expect(conversions).toHaveLength(2)
    conversions[1].resolve()

    await expect(metadata).resolves.toEqual({ thumbnail: { width: 100, height: 200 } })
  })
})
