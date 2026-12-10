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

import { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import { type Request, type Response } from 'express'

import { type BlobHead, type BlobStorage, type Datalake, type Location } from '../datalake'
import { type S3Bucket } from '../s3'
import { handleS3CreateBlob, handleS3CreateBlobParams } from './s3'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))

describe('S3 upload handlers', () => {
  const workspace = 'ws' as WorkspaceUuid
  const configured: Record<string, string> = { eu: 'blobs', weur: 'secondary' }

  let ctx: MeasureMetricsContext
  let selectStorage: jest.Mock
  let create: jest.Mock
  let datalake: Datalake
  let status: jest.Mock
  let json: jest.Mock
  let send: jest.Mock
  let res: Response

  const makeRequest = (query: Request['query'], body: Record<string, unknown>, name?: string): Request => {
    const req: Partial<Request> = { params: name !== undefined ? { workspace, name } : { workspace }, query, body }
    return req as Request
  }

  beforeEach(() => {
    ctx = new MeasureMetricsContext('s3-handlers-test', {})

    selectStorage = jest.fn(async (_ctx: unknown, _ws: unknown, location?: Location): Promise<BlobStorage> => {
      const selected: Location = location ?? 'eu'
      const bucket: Partial<S3Bucket> = { bucket: configured[selected] }
      return { location: selected, bucket: bucket as S3Bucket }
    })
    const head: BlobHead = { name: 'blob', etag: 'etag', size: 1, contentType: 'video/mp4', lastModified: 0 }
    create = jest.fn().mockResolvedValue(head)

    const mock: Partial<Datalake> = {
      selectStorage,
      create,
      supportsLocation: (location: Location) => configured[location] !== undefined
    }
    datalake = mock as Datalake

    json = jest.fn()
    send = jest.fn()
    status = jest.fn().mockReturnValue({ json, send })
    const response: Partial<Response> = { status }
    res = response as Response
  })

  describe('upload params', () => {
    it('uses default storage when location is not requested', async () => {
      await handleS3CreateBlobParams(ctx, makeRequest({}, {}), res, datalake)

      expect(selectStorage).toHaveBeenCalledWith(ctx, workspace, undefined)
      expect(status).toHaveBeenCalledWith(200)
      expect(json).toHaveBeenCalledWith({ location: 'eu', bucket: 'blobs' })
    })

    it('uses requested storage location', async () => {
      await handleS3CreateBlobParams(ctx, makeRequest({ location: 'weur' }, {}), res, datalake)

      expect(selectStorage).toHaveBeenCalledWith(ctx, workspace, 'weur')
      expect(json).toHaveBeenCalledWith({ location: 'weur', bucket: 'secondary' })
    })

    it.each(['mars', 'apac'])('rejects unknown or not configured location %s', async (location) => {
      await handleS3CreateBlobParams(ctx, makeRequest({ location }, {}), res, datalake)

      expect(status).toHaveBeenCalledWith(400)
      expect(selectStorage).not.toHaveBeenCalled()
    })
  })

  describe('create blob', () => {
    it('requires filename', async () => {
      await handleS3CreateBlob(ctx, makeRequest({}, {}, 'blob'), res, datalake)

      expect(status).toHaveBeenCalledWith(400)
      expect(create).not.toHaveBeenCalled()
    })

    it('creates blob in default storage when location is not provided', async () => {
      await handleS3CreateBlob(ctx, makeRequest({}, { filename: 'file' }, 'blob'), res, datalake)

      expect(create).toHaveBeenCalledWith(ctx, workspace, 'blob', 'file', undefined)
      expect(status).toHaveBeenCalledWith(200)
    })

    it('creates blob in requested storage location', async () => {
      await handleS3CreateBlob(ctx, makeRequest({}, { filename: 'file', location: 'weur' }, 'blob'), res, datalake)

      expect(create).toHaveBeenCalledWith(ctx, workspace, 'blob', 'file', 'weur')
      expect(status).toHaveBeenCalledWith(200)
    })

    it('rejects not configured location', async () => {
      await handleS3CreateBlob(ctx, makeRequest({}, { filename: 'file', location: 'apac' }, 'blob'), res, datalake)

      expect(status).toHaveBeenCalledWith(400)
      expect(create).not.toHaveBeenCalled()
    })

    it('responds with 404 when file is missing in storage', async () => {
      create.mockResolvedValueOnce(null)

      await handleS3CreateBlob(ctx, makeRequest({}, { filename: 'file', location: 'weur' }, 'blob'), res, datalake)

      expect(status).toHaveBeenCalledWith(404)
    })
  })
})
