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
import { DatalakeClient } from '../client'

describe('DatalakeClient S3 upload', () => {
  const workspace = 'ws' as WorkspaceUuid
  const originalFetch = global.fetch
  let ctx: MeasureMetricsContext
  let fetchMock: jest.Mock
  let client: DatalakeClient

  beforeEach(() => {
    ctx = new MeasureMetricsContext('datalake-client-test', {})
    fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify({ location: 'eu', bucket: 'blobs' })))
    global.fetch = fetchMock
    client = new DatalakeClient('http://datalake:4030', 'token')
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('requests upload params for default location', async () => {
    await client.getS3UploadParams(ctx, workspace)

    expect(String(fetchMock.mock.calls[0][0])).toBe('http://datalake:4030/upload/s3/ws')
  })

  it('requests upload params for specific location', async () => {
    await client.getS3UploadParams(ctx, workspace, 'weur')

    expect(String(fetchMock.mock.calls[0][0])).toBe('http://datalake:4030/upload/s3/ws?location=weur')
  })

  it('passes location when creating blob from S3 file', async () => {
    await client.createFromS3(ctx, workspace, 'blob', { filename: 'file', location: 'weur' })

    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('http://datalake:4030/upload/s3/ws/blob')
    expect(JSON.parse(init.body)).toEqual({ filename: 'file', location: 'weur' })
  })

  it('omits location when it is not set', async () => {
    await client.createFromS3(ctx, workspace, 'blob', { filename: 'file', location: undefined })

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ filename: 'file' })
  })
})
