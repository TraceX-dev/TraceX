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

import type { MeasureContext, WorkspaceIds, WorkspaceUuid } from '@hcengineering/core'
import type { DatalakeConfig } from '@hcengineering/datalake'
import type { S3Config } from '@hcengineering/s3'
import config from '../config'
import { getS3UploadParams, saveFile } from '../storage'

const mockGetS3UploadParams = jest.fn()
const mockCreateFromS3 = jest.fn()
const mockStat = jest.fn()

jest.mock('../config', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/server-token', () => ({ generateToken: jest.fn(() => 'token') }))
jest.mock('@hcengineering/s3', () => ({ S3Service: jest.fn() }))
jest.mock('@hcengineering/datalake', () => ({
  createDatalakeClient: jest.fn(() => ({
    getS3UploadParams: mockGetS3UploadParams,
    createFromS3: mockCreateFromS3
  })),
  DatalakeService: jest.fn(() => ({ stat: mockStat }))
}))

describe('love recordings storage location', () => {
  const ctx: Partial<MeasureContext> = {}
  const workspace = 'ws' as WorkspaceUuid
  const wsIds: WorkspaceIds = { uuid: workspace, url: '' }
  const datalakeConfig: DatalakeConfig = { name: 'datalake', kind: 'datalake', endpoint: 'http://datalake:4030' }
  const s3Config: S3Config = {
    name: 's3',
    kind: 's3',
    endpoint: 'https://recordings-s3.example',
    accessKey: 'access',
    secretKey: 'secret',
    region: 'eu-central'
  }

  beforeEach(() => {
    jest.clearAllMocks()
    Reflect.deleteProperty(config, 'StorageLocation')
    mockGetS3UploadParams.mockResolvedValue({ location: 'eu', bucket: 'blobs' })
    mockCreateFromS3.mockResolvedValue(undefined)
    mockStat.mockResolvedValue({ _id: 'file.mp4' })
  })

  it('requests upload params for default location when STORAGE_LOCATION is not set', async () => {
    const params = await getS3UploadParams(ctx as MeasureContext, wsIds, datalakeConfig, s3Config)

    expect(mockGetS3UploadParams).toHaveBeenCalledWith(ctx, workspace, undefined)
    expect(params.bucket).toBe('blobs')
  })

  it('requests upload params for configured location', async () => {
    Object.assign(config, { StorageLocation: 'weur' })
    mockGetS3UploadParams.mockResolvedValue({ location: 'weur', bucket: 'recordings' })

    const params = await getS3UploadParams(ctx as MeasureContext, wsIds, datalakeConfig, s3Config)

    expect(mockGetS3UploadParams).toHaveBeenCalledWith(ctx, workspace, 'weur')
    expect(params).toMatchObject({
      bucket: 'recordings',
      endpoint: 'https://recordings-s3.example',
      accessKey: 'access',
      secret: 'secret',
      region: 'eu-central'
    })
    expect(params.filepath).toMatch(/^[0-9a-f-]+\.mp4$/)
  })

  it('registers the recording in default location when STORAGE_LOCATION is not set', async () => {
    await saveFile(ctx as MeasureContext, wsIds, datalakeConfig, s3Config, 'file.mp4')

    expect(mockCreateFromS3).toHaveBeenCalledWith(ctx, workspace, 'file.mp4', {
      filename: 'file.mp4',
      location: undefined
    })
  })

  it('registers the recording in configured location', async () => {
    Object.assign(config, { StorageLocation: 'weur' })

    const blob = await saveFile(ctx as MeasureContext, wsIds, datalakeConfig, s3Config, 'file.mp4')

    expect(mockCreateFromS3).toHaveBeenCalledWith(ctx, workspace, 'file.mp4', {
      filename: 'file.mp4',
      location: 'weur'
    })
    expect(mockStat).toHaveBeenCalledWith(ctx, wsIds, 'file.mp4')
    expect(blob).toEqual({ _id: 'file.mp4' })
  })

  it('requires S3 storage config in datalake mode', async () => {
    await expect(getS3UploadParams(ctx as MeasureContext, wsIds, datalakeConfig, undefined)).rejects.toThrow(
      'Please provide S3 storage config'
    )
  })
})
