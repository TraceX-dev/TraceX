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

import { MeasureMetricsContext, type Tx, type WorkspaceUuid } from '@hcengineering/core'
import { type PlatformQueueProducer } from '@hcengineering/server-core'

import { type CacheConfig } from '../config'
import { type S3Bucket, type S3Object } from '../s3'
import { DatalakeImpl } from './datalake'
import { type BlobDataRecord, type BlobDB } from './db'
import { stringToUUID } from './encodings'
import { type Location } from './types'
import { assertUniqueLocations, isLocation } from './utils'

describe('isLocation', () => {
  it.each(['eu', 'weur', 'eeur', 'wnam', 'enam', 'apac'])('accepts %s', (value) => {
    expect(isLocation(value)).toBe(true)
  })

  it.each([undefined, null, '', 'EU', 'mars', 42, ['eu'], { location: 'eu' }])('rejects %p', (value) => {
    expect(isLocation(value)).toBe(false)
  })
})

describe('assertUniqueLocations', () => {
  it('accepts buckets with different locations', () => {
    expect(() => {
      assertUniqueLocations([{ location: 'eu' }, { location: 'weur' }])
    }).not.toThrow()
  })

  it('rejects buckets sharing a location', () => {
    expect(() => {
      assertUniqueLocations([{ location: 'eu' }, { location: 'weur' }, { location: 'eu' }])
    }).toThrow('Duplicate bucket location "eu"')
  })
})

describe('DatalakeImpl storage location', () => {
  const workspace = 'ws' as WorkspaceUuid
  const object: S3Object = { key: 'file', etag: 'etag', size: 10, contentType: 'video/mp4', lastModified: 1 }
  const hash = stringToUUID(object.etag)
  const cache: CacheConfig = { enabled: false, blobSize: 0, blobCount: 0 }

  let ctx: MeasureMetricsContext
  let heads: Record<string, jest.Mock>
  let deletes: Record<string, jest.Mock>
  let getData: jest.Mock
  let createBlob: jest.Mock
  let createBlobData: jest.Mock
  let datalake: DatalakeImpl

  const makeBucket = (name: string): S3Bucket => {
    heads[name] = jest.fn().mockResolvedValue(null)
    deletes[name] = jest.fn().mockResolvedValue(undefined)
    const bucket: Partial<S3Bucket> = { bucket: name, head: heads[name], delete: deletes[name] }
    return bucket as S3Bucket
  }

  beforeEach(() => {
    ctx = new MeasureMetricsContext('datalake-test', {})
    heads = {}
    deletes = {}

    getData = jest.fn().mockResolvedValue(null)
    createBlob = jest.fn().mockResolvedValue(undefined)
    createBlobData = jest.fn().mockResolvedValue(undefined)
    const db: Partial<BlobDB> = { getData, createBlob, createBlobData }

    const producer: Partial<PlatformQueueProducer<Tx>> = { send: jest.fn().mockResolvedValue(undefined) }

    const buckets: Array<{ location: Location, bucket: S3Bucket }> = [
      { location: 'eu', bucket: makeBucket('blobs') },
      { location: 'weur', bucket: makeBucket('secondary') }
    ]

    datalake = new DatalakeImpl(db as BlobDB, buckets, producer as PlatformQueueProducer<Tx>, {
      cacheControl: 'no-cache',
      cache
    })
  })

  it('selects the first bucket by default', async () => {
    const { location, bucket } = await datalake.selectStorage(ctx, workspace)

    expect(location).toBe('eu')
    expect(bucket.bucket).toBe('blobs')
  })

  it('selects bucket by requested location', async () => {
    const { location, bucket } = await datalake.selectStorage(ctx, workspace, 'weur')

    expect(location).toBe('weur')
    expect(bucket.bucket).toBe('secondary')
  })

  it('rejects location without configured bucket', async () => {
    await expect(datalake.selectStorage(ctx, workspace, 'apac')).rejects.toThrow('Unsupported location: apac')
  })

  it('reports configured locations only', () => {
    expect(datalake.supportsLocation('eu')).toBe(true)
    expect(datalake.supportsLocation('weur')).toBe(true)
    expect(datalake.supportsLocation('apac')).toBe(false)
  })

  it('creates blob from a file in the default bucket', async () => {
    heads.blobs.mockResolvedValue(object)

    const head = await datalake.create(ctx, workspace, 'blob', 'file')

    expect(head).toMatchObject({ name: 'blob', size: 10, contentType: 'video/mp4', etag: hash })
    expect(heads.blobs).toHaveBeenCalledWith(ctx, 'file')
    expect(heads.secondary).not.toHaveBeenCalled()
    expect(createBlobData).toHaveBeenCalledWith(ctx, {
      workspace,
      name: 'blob',
      hash,
      location: 'eu',
      filename: 'file',
      size: 10,
      type: 'video/mp4'
    })
  })

  it('creates blob from a file in the requested location', async () => {
    heads.secondary.mockResolvedValue(object)

    const head = await datalake.create(ctx, workspace, 'blob', 'file', 'weur')

    expect(head).not.toBeNull()
    expect(heads.secondary).toHaveBeenCalledWith(ctx, 'file')
    expect(heads.blobs).not.toHaveBeenCalled()
    expect(getData).toHaveBeenCalledWith(ctx, { hash, location: 'weur' })
    expect(createBlobData).toHaveBeenCalledWith(ctx, expect.objectContaining({ location: 'weur', filename: 'file' }))
  })

  it('does not look for the file in other buckets', async () => {
    heads.blobs.mockResolvedValue(object)

    const head = await datalake.create(ctx, workspace, 'blob', 'file', 'weur')

    expect(head).toBeNull()
    expect(createBlob).not.toHaveBeenCalled()
    expect(createBlobData).not.toHaveBeenCalled()
  })

  it('deduplicates data within the requested location', async () => {
    const existing: BlobDataRecord = { hash, location: 'weur', filename: 'existing', size: 10, type: 'video/mp4' }
    heads.secondary.mockResolvedValue(object)
    getData.mockResolvedValue(existing)

    await datalake.create(ctx, workspace, 'blob', 'file', 'weur')

    expect(deletes.secondary).toHaveBeenCalledWith(ctx, 'file')
    expect(deletes.blobs).not.toHaveBeenCalled()
    expect(createBlob).toHaveBeenCalledWith(ctx, { workspace, name: 'blob', hash, location: 'weur' })
    expect(createBlobData).not.toHaveBeenCalled()
  })
})
