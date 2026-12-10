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

import { type Cache } from '../cache'
import { createPreviewService, type PreviewService, type ThumbnailParams } from '../service'
import { type TemporaryDir } from '../tempdir'
import { type PreviewFile } from '../types'

const IMAGE = 'image/png'
const DOC = 'application/msword'

// Source image generation of the fake providers, controlled by tests
const mockGenerate = jest.fn()

jest.mock('../utils/sharp', () => ({ transformImage: jest.fn(async () => ({ contentType: 'image/webp' })) }))

jest.mock('../providers', () => {
  class FakeProvider {
    readonly prefix: string = ''
    supports (contentType: string): boolean {
      return this.prefix !== '' && contentType.startsWith(this.prefix)
    }

    async image (_ctx: unknown, _workspace: string, name: string): Promise<PreviewFile> {
      return await mockGenerate(name)
    }

    async metadata (): Promise<object> {
      return {}
    }
  }
  class ImageProvider extends FakeProvider {
    readonly prefix = 'image/'
  }
  class DocProvider extends FakeProvider {
    readonly prefix = 'application/msword'
    readonly selfLimited = true
  }
  return {
    ImageProvider,
    DocProvider,
    PdfProvider: FakeProvider,
    VideoProvider: FakeProvider,
    FallbackProvider: FakeProvider
  }
})

jest.mock('../providers/octet', () => ({
  OctetStreamProvider: class {
    supports (): boolean {
      return false
    }
  }
}))

interface Generation {
  name: string
  resolve: () => void
  reject: (err: Error) => void
}

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20))
}

function thumbnailParams (width: number, format: ThumbnailParams['format'] = 'webp'): ThumbnailParams {
  return { fit: 'cover', format, width, height: width }
}

describe('PreviewService', () => {
  const ctx = new MeasureMetricsContext('test', {})
  const workspace = 'workspace' as WorkspaceUuid

  let generations: Generation[]
  let blobs: Map<string, string>
  let counter: number

  const noCache: Cache = {
    enabled: () => false,
    get: () => undefined,
    put: async (_key, value) => value,
    delete: () => {},
    close: async () => {}
  }

  function createService (concurrency: number): PreviewService {
    const storage = {
      stat: jest.fn(async (_ctx: unknown, _ws: unknown, name: string) => {
        const contentType = blobs.get(name)
        return contentType !== undefined ? { contentType, etag: `etag-${name}` } : undefined
      })
    }
    const tempDir = { tmpFile: () => `/tmp/thumb-${counter++}`, rm: jest.fn() }
    return createPreviewService(
      storage as unknown as StorageAdapter,
      noCache,
      tempDir as unknown as TemporaryDir,
      concurrency
    )
  }

  function running (): string[] {
    return generations.map((it) => it.name)
  }

  function complete (name: string): void {
    const index = generations.findIndex((it) => it.name === name)
    expect(index).not.toBe(-1)
    generations.splice(index, 1)[0].resolve()
  }

  beforeEach(() => {
    generations = []
    counter = 0
    blobs = new Map()

    mockGenerate.mockReset()
    mockGenerate.mockImplementation(async (name: string) => {
      await new Promise<void>((resolve, reject) => {
        generations.push({ name, resolve, reject })
      })
      return { mimeType: 'image/png', filePath: `/tmp/source-${name}` }
    })
  })

  it('should return undefined for a missing blob', async () => {
    const service = createService(10)

    await expect(service.thumbnail(ctx, workspace, 'missing', thumbnailParams(72))).resolves.toBeUndefined()
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('should return thumbnail with blob etag', async () => {
    blobs.set('image', IMAGE)
    const service = createService(10)

    const promise = service.thumbnail(ctx, workspace, 'image', thumbnailParams(72))
    await flush()
    complete('image')

    await expect(promise).resolves.toEqual({ filePath: '/tmp/thumb-0', mimeType: 'image/webp', etag: 'etag-image' })
  })

  it('should generate source image once for thumbnails of different sizes and formats', async () => {
    blobs.set('doc', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72, 'avif')),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72))
    ]
    await flush()

    expect(mockGenerate).toHaveBeenCalledTimes(1)
    complete('doc')

    const results = await Promise.all(promises)
    expect(results.every((it) => it !== undefined)).toBe(true)
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('should generate source images of different blobs independently', async () => {
    blobs.set('doc-1', DOC)
    blobs.set('doc-2', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc-1', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc-2', thumbnailParams(72))
    ]
    await flush()

    expect(running().sort()).toEqual(['doc-1', 'doc-2'])
    complete('doc-1')
    complete('doc-2')
    await Promise.all(promises)
  })

  it('should fail all waiting requests and retry on the next one', async () => {
    blobs.set('doc', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
    ]
    await flush()
    generations.splice(0, 1)[0].reject(new Error('LibreOffice timed out'))

    const results = await Promise.allSettled(promises)
    expect(results.map((it) => it.status)).toEqual(['rejected', 'rejected'])
    expect(mockGenerate).toHaveBeenCalledTimes(1)

    // the failure is not remembered by the deduplication
    const retry = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72))
    await flush()
    expect(mockGenerate).toHaveBeenCalledTimes(2)
    complete('doc')
    await expect(retry).resolves.toBeDefined()
  })

  it('should limit concurrent generation of regular previews', async () => {
    const names = ['image-1', 'image-2', 'image-3', 'image-4', 'image-5']
    names.forEach((name) => blobs.set(name, IMAGE))
    const service = createService(2)

    const promises = names.map((name) => service.thumbnail(ctx, workspace, name, thumbnailParams(72)))
    await flush()
    expect(running()).toHaveLength(2)

    complete(running()[0])
    await flush()
    expect(running()).toHaveLength(2)
    expect(mockGenerate).toHaveBeenCalledTimes(3)

    while (mockGenerate.mock.calls.length < names.length || running().length > 0) {
      expect(running().length).toBeLessThanOrEqual(2)
      if (running().length > 0) {
        complete(running()[0])
      }
      await flush()
    }
    await expect(Promise.all(promises)).resolves.toHaveLength(names.length)
  })

  it('should not hold shared slots for self-limited providers', async () => {
    const docs = ['doc-1', 'doc-2', 'doc-3']
    docs.forEach((name) => blobs.set(name, DOC))
    blobs.set('image', IMAGE)
    const service = createService(1)

    // documents wait in the queue of their own provider
    const pending = docs.map((name) => service.thumbnail(ctx, workspace, name, thumbnailParams(72)))
    await flush()
    expect(running().sort()).toEqual(docs)

    // and do not block previews of other types meanwhile
    const image = service.thumbnail(ctx, workspace, 'image', thumbnailParams(72))
    await flush()
    expect(running()).toContain('image')
    complete('image')
    await expect(image).resolves.toBeDefined()

    docs.forEach(complete)
    await Promise.all(pending)
  })
})
