//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { type Blob, type MeasureContext, type WorkspaceUuid, RateLimiter, withContext } from '@hcengineering/core'
import { type StorageAdapter } from '@hcengineering/server-core'

import { type Cache, withCache } from './cache'
import { BadRequestError, NotFoundError } from './error'
import { DocProvider, ImageProvider, FallbackProvider, PdfProvider, VideoProvider } from './providers'
import { TemporaryDir } from './tempdir'
import { type PreviewFile, type PreviewMetadata, type PreviewProvider } from './types'
import { transformImage } from './utils/sharp'
import { SingleFlight } from './singleflight'
import { OctetStreamProvider } from './providers/octet'
import { type DocProviderOptions } from './providers/doc'

// Blobs under fixed keys that are replaced in place, so they must not be cached as immutable.
const mutableBlobNames = new Set(['logo'])

export function isMutableBlob (name: string): boolean {
  return mutableBlobNames.has(name)
}

export interface ThumbnailParams {
  fit: 'cover' | 'contain'
  format: 'webp' | 'avif' | 'jpeg' | 'png'
  height: number | undefined
  width: number | undefined
}

export interface PreviewService {
  metadata: (ctx: MeasureContext, workspace: WorkspaceUuid, name: string) => Promise<PreviewMetadata>
  thumbnail: (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    params: ThumbnailParams
  ) => Promise<PreviewFile | undefined>
}

export function createPreviewService (
  storage: StorageAdapter,
  cache: Cache,
  tempDir: TemporaryDir,
  concurrency: number = 10,
  docOptions: DocProviderOptions = {}
): PreviewService {
  const imageProvider = new ImageProvider(storage, tempDir)
  const providers: PreviewProvider[] = [
    imageProvider,
    new DocProvider(storage, tempDir, docOptions),
    new PdfProvider(storage, tempDir),
    new VideoProvider(storage, tempDir),
    new OctetStreamProvider(storage, tempDir),
    new FallbackProvider(imageProvider)
  ]
  return new PreviewServiceImpl(storage, cache, tempDir, providers, concurrency)
}

class PreviewServiceImpl implements PreviewService {
  private readonly limiter: RateLimiter
  private readonly single: SingleFlight<PreviewFile | undefined>
  // Deduplicates source image generation shared by thumbnails of different sizes/formats
  private readonly imageSingle: SingleFlight<PreviewFile>

  constructor (
    private readonly storage: StorageAdapter,
    private readonly cache: Cache,
    private readonly tempDir: TemporaryDir,
    private readonly providers: PreviewProvider[],
    concurrency: number = 10
  ) {
    this.single = new SingleFlight<PreviewFile | undefined>()
    this.imageSingle = new SingleFlight<PreviewFile>()
    this.limiter = new RateLimiter(concurrency)
  }

  @withContext('metadata')
  async metadata (ctx: MeasureContext, workspace: WorkspaceUuid, name: string): Promise<PreviewMetadata> {
    const stat = await this.statBlob(ctx, workspace, name)
    if (stat === undefined) {
      throw new NotFoundError()
    }
    const provider = this.findProvider(ctx, stat.contentType)

    return await ctx.with(
      'metadata',
      { contentType: stat.contentType },
      (ctx) => {
        return provider.metadata(ctx, workspace, name, stat.contentType)
      },
      { workspace }
    )
  }

  async thumbnail (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    params: ThumbnailParams
  ): Promise<PreviewFile | undefined> {
    // Mutable blobs key their cache by etag; others skip the extra stat.
    const mutable = isMutableBlob(name)
    const knownStat = mutable ? await this.statBlob(ctx, workspace, name) : undefined
    if (mutable && knownStat === undefined) {
      return undefined
    }
    const version = knownStat?.etag
    const imageKey = this.imageKey(workspace, name, version)
    const thumbKey = this.thumbnailKey(workspace, name, params, version)

    return await this.single.execute(thumbKey, () => {
      return withCache(ctx, this.cache, thumbKey, async () => {
        const stat = knownStat ?? (await this.statBlob(ctx, workspace, name))
        if (stat === undefined) {
          return undefined
        }
        const provider = this.findProvider(ctx, stat.contentType)

        const image = await this.imageSingle.execute(imageKey, () => {
          return withCache(ctx, this.cache, imageKey, () => {
            return ctx.with(
              'thumbnail',
              { contentType: stat.contentType },
              (ctx) => {
                const generate = (): Promise<PreviewFile> => provider.image(ctx, workspace, name, stat.contentType)
                // self-limited providers must not occupy shared slots while waiting in their own queue
                return provider.selfLimited === true ? generate() : this.limiter.exec(generate)
              },
              { workspace }
            )
          })
        })

        const thumbPath = this.tempDir.tmpFile()
        const { contentType } = await ctx.with('transformImage', { format: params.format }, () =>
          transformImage(image.filePath, thumbPath, params)
        )

        return {
          filePath: thumbPath,
          mimeType: contentType,
          etag: stat.etag
        }
      })
    })
  }

  @withContext('stat-blob')
  async statBlob (ctx: MeasureContext, workspace: WorkspaceUuid, name: string): Promise<Blob | undefined> {
    const wsId = { uuid: workspace } as any

    return await this.storage.stat(ctx, wsId, name)
  }

  findProvider (ctx: MeasureContext, contentType: string): PreviewProvider {
    const provider = this.providers.find((it) => it.supports(contentType))
    if (provider != null) {
      return provider
    }

    throw new BadRequestError(`Unsupported content type: ${contentType}`)
  }

  // No suffix for ordinary blobs keeps existing cache keys valid; sanitized for file paths.
  private versionSuffix (version: string | undefined): string {
    return version === undefined ? '' : `-${version.replace(/[^a-zA-Z0-9]/g, '')}`
  }

  private imageKey (workspaceId: string, name: string, version?: string): string {
    return `image/${workspaceId}/${name}${this.versionSuffix(version)}`
  }

  private thumbnailKey (workspaceId: string, name: string, params: ThumbnailParams, version?: string): string {
    return `thumbnail/${workspaceId}/${name}-${params.width}-${params.height}-${params.format}${this.versionSuffix(
      version
    )}`
  }
}
