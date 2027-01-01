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

import type { LoadModelResponse, TxPersistenceStore } from '@hcengineering/core'
import { platformNow } from '@hcengineering/core'

const dbName = 'model.db.persistence'
const dbVersion = 2
const storeName = 'model'

// The model cache is optional: if IndexedDB doesn't answer in time, load the model from the server.
const defaultTimeoutMs = 3000

interface StoredModel {
  id: string
  model: LoadModelResponse
}

function warn (message: string, error?: unknown): void {
  console.warn(`[model-cache] ${message}, continue without cache`, error ?? '')
}

/**
 * IndexedDB cache of workspace models. Never rejects and never waits longer than the timeout,
 * since a workspace can't be opened until the cache has answered.
 */
export class ModelCache {
  private db: IDBDatabase | undefined
  private readonly ready: Promise<void>

  constructor (
    factory: IDBFactory,
    private readonly timeoutMs: number = defaultTimeoutMs
  ) {
    this.ready = this.open(factory)
  }

  private open (factory: IDBFactory): Promise<void> {
    const st = platformNow()
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        warn(`IndexedDB is not opened in ${this.timeoutMs}ms`)
        resolve()
      }, this.timeoutMs)
      const done = (): void => {
        clearTimeout(timer)
        resolve()
      }

      try {
        const request = factory.open(dbName, dbVersion)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'id' })
          }
        }
        request.onsuccess = () => {
          // May happen after blocked or timeout, the database is still usable for next operations.
          const db = request.result
          db.onclose = () => {
            this.db = undefined
          }
          // Don't block upgrade or removal of the database requested by another tab.
          db.onversionchange = () => {
            this.db = undefined
            db.close()
          }
          this.db = db
          console.log('init DB complete', platformNow() - st)
          done()
        }
        request.onerror = () => {
          warn('failed to open IndexedDB', request.error)
          done()
        }
        request.onblocked = () => {
          warn('IndexedDB is blocked by another tab')
          done()
        }
      } catch (err: unknown) {
        // open() throws if storage access is denied.
        warn('IndexedDB is not available', err)
        done()
      }
    })
  }

  private read (db: IDBDatabase, workspace: string): Promise<StoredModel | undefined> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        warn(`model is not read in ${this.timeoutMs}ms`)
        resolve(undefined)
      }, this.timeoutMs)
      const done = (value?: StoredModel): void => {
        clearTimeout(timer)
        resolve(value)
      }

      try {
        const transaction = db.transaction(storeName, 'readonly')
        const request: IDBRequest<StoredModel | undefined> = transaction.objectStore(storeName).get(workspace)
        request.onsuccess = () => {
          done(request.result)
        }
        request.onerror = () => {
          warn('failed to read model', request.error)
          done()
        }
        transaction.onabort = () => {
          warn('model read is aborted', transaction.error)
          done()
        }
      } catch (err: unknown) {
        warn('failed to read model', err)
        done()
      }
    })
  }

  async load (workspace: string): Promise<LoadModelResponse> {
    await this.ready
    const stored = this.db !== undefined ? await this.read(this.db, workspace) : undefined
    return stored?.model ?? { full: true, transactions: [], hash: '' }
  }

  async store (workspace: string, model: LoadModelResponse): Promise<void> {
    await this.ready
    if (this.db === undefined) return
    try {
      const transaction = this.db.transaction(storeName, 'readwrite')
      transaction.onabort = () => {
        // For example, disk quota is exceeded.
        warn('failed to store model', transaction.error)
      }
      transaction.objectStore(storeName).put({ id: workspace, model })
    } catch (err: unknown) {
      warn('failed to store model', err)
    }
  }

  forWorkspace (workspace: string): TxPersistenceStore {
    return {
      load: async () => await this.load(workspace),
      store: async (model) => {
        await this.store(workspace, model)
      }
    }
  }
}
