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

import { startVersionSync, VERSION_SYNC_INTERVAL_MS } from '../version-sync'

describe('startVersionSync', () => {
  const originalFetch = globalThis.fetch
  const fetchMock = jest.fn()
  const requestUpdateCheck = jest.fn()
  const onMatch = jest.fn()

  const respond = (serverVersion?: string, deployedVersion?: string): void => {
    fetchMock.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.endsWith('/config.json') ? { VERSION: deployedVersion } : { serverVersion })
    }))
  }
  const start = (): (() => void) =>
    startVersionSync({
      endpoint: 'wss://transactor.example',
      frontUrl: 'https://front.example',
      frontVersion: '1.0.1',
      requestUpdateCheck,
      onMatch
    })
  const nextTick = async (): Promise<void> => {
    await jest.advanceTimersByTimeAsync(VERSION_SYNC_INTERVAL_MS)
  }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    fetchMock.mockReset()
    requestUpdateCheck.mockReset()
    onMatch.mockReset()
    globalThis.fetch = fetchMock
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('requests an update check immediately and keeps polling while versions differ', async () => {
    respond('1.0.2')
    const stop = start()
    expect(requestUpdateCheck).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()

    await nextTick()
    await nextTick()
    expect(requestUpdateCheck).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][0]).toBe('https://transactor.example/api/v1/version')
    expect(onMatch).not.toHaveBeenCalled()
    stop()
  })

  it('survives an unavailable server and an older server without the field', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    start()
    await nextTick()
    respond(undefined)
    await nextTick()
    expect(onMatch).not.toHaveBeenCalled()

    respond('1.0.1')
    await nextTick()
    await nextTick()
    expect(onMatch).toHaveBeenCalledTimes(1)
  })

  it('prefers the transactor version while the front service is still not upgraded', async () => {
    respond('1.0.2', '1.0.1')
    const stop = start()
    await nextTick()
    await nextTick()
    expect(onMatch).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('https://front.example/config.json')
    stop()
  })

  it('falls back to the front service version when it changes to the application version', async () => {
    respond(undefined, '1.0.0')
    start()
    await nextTick()
    expect(onMatch).not.toHaveBeenCalled()

    respond(undefined, '1.0.1')
    await nextTick()
    expect(onMatch).toHaveBeenCalledTimes(1)
  })

  it('does not reload repeatedly when the front service matches from the beginning', async () => {
    respond(undefined, '1.0.1')
    const stop = start()
    await nextTick()
    await nextTick()
    await nextTick()
    expect(onMatch).not.toHaveBeenCalled()
    stop()
  })

  it('does nothing after it is stopped', async () => {
    respond('1.0.1')
    const stop = start()
    stop()
    await nextTick()
    expect(requestUpdateCheck).toHaveBeenCalledTimes(1)
    expect(onMatch).not.toHaveBeenCalled()
  })
})
