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

import type { LoadModelResponse } from '@hcengineering/core'
import { ModelCache } from '../persistence'

const timeoutMs = 30
const empty: LoadModelResponse = { full: true, transactions: [], hash: '' }
const model: LoadModelResponse = { full: true, transactions: [], hash: 'some-hash' }

type OpenOutcome = 'success' | 'error' | 'blocked' | 'hang' | 'throw'

interface FakeOptions {
  read?: 'success' | 'error' | 'abort' | 'hang'
  write?: 'success' | 'throw'
}

class FakeIndexedDB {
  request: any = { error: new Error('open failed') }
  data = new Map<string, any>()
  closed = false

  constructor (
    readonly outcome: OpenOutcome,
    readonly options: FakeOptions = {}
  ) {}

  readonly db: any = {
    close: () => {
      this.closed = true
    },
    transaction: (_: string, mode: string) => {
      if (mode === 'readwrite' && this.options.write === 'throw') throw new Error('write failed')
      const transaction: any = { error: new Error('aborted') }
      transaction.objectStore = () => ({
        put: (value: any) => this.data.set(value.id, value),
        get: (id: string) => {
          const request: any = { error: new Error('read failed') }
          setTimeout(() => {
            const read = this.options.read ?? 'success'
            if (read === 'success') {
              request.result = this.data.get(id)
              request.onsuccess()
            } else if (read === 'error') {
              request.onerror()
            } else if (read === 'abort') {
              transaction.onabort()
            }
          }, 0)
          return request
        }
      })
      return transaction
    }
  }

  succeed (): void {
    this.request.result = this.db
    this.request.onsuccess()
  }

  open (): any {
    if (this.outcome === 'throw') throw new Error('access denied')
    setTimeout(() => {
      if (this.outcome === 'success') this.succeed()
      if (this.outcome === 'error') this.request.onerror()
      if (this.outcome === 'blocked') this.request.onblocked()
    }, 0)
    return this.request
  }
}

function createCache (fake: FakeIndexedDB, timeout = timeoutMs): ModelCache {
  return new ModelCache(fake as unknown as IDBFactory, timeout)
}

describe('ModelCache', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('stores and loads model per workspace', async () => {
    const store = createCache(new FakeIndexedDB('success')).forWorkspace('ws1')
    expect(await store.load()).toEqual(empty)
    await store.store(model)
    expect(await store.load()).toEqual(model)
    expect(warn).not.toHaveBeenCalled()
  })

  // Long timeout: the event itself must release the load, not the timer.
  it.each<OpenOutcome>(['error', 'blocked', 'throw'])('continues without cache on open %s', async (outcome) => {
    const cache = createCache(new FakeIndexedDB(outcome), 60000)
    expect(await cache.load('ws1')).toEqual(empty)
    await cache.store('ws1', model)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('continues without cache if open never answers', async () => {
    const cache = createCache(new FakeIndexedDB('hang'))
    expect(await cache.load('ws1')).toEqual(empty)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('uses the database opened after timeout', async () => {
    const fake = new FakeIndexedDB('hang')
    const cache = createCache(fake)
    expect(await cache.load('ws1')).toEqual(empty)
    fake.succeed()
    await cache.store('ws1', model)
    expect(await cache.load('ws1')).toEqual(model)
  })

  it.each(['error', 'abort'] as const)('returns empty model on read %s', async (read) => {
    const cache = createCache(new FakeIndexedDB('success', { read }), 60000)
    expect(await cache.load('ws1')).toEqual(empty)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('returns empty model if read never answers', async () => {
    const cache = createCache(new FakeIndexedDB('success', { read: 'hang' }))
    expect(await cache.load('ws1')).toEqual(empty)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not fail if store throws', async () => {
    const cache = createCache(new FakeIndexedDB('success', { write: 'throw' }))
    await expect(cache.store('ws1', model)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('releases the database for other tabs on version change', async () => {
    const fake = new FakeIndexedDB('success')
    const cache = createCache(fake)
    await cache.store('ws1', model)
    fake.db.onversionchange()
    expect(fake.closed).toBe(true)
    expect(await cache.load('ws1')).toEqual(empty)
  })
})
