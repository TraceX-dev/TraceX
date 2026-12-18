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

import core, {
  type Class,
  type Doc,
  type Domain,
  type Hierarchy,
  MeasureMetricsContext,
  type ModelDb,
  type Ref,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { ContentTextAdapter, DbAdapter, FullTextAdapter, StorageAdapter } from '@hcengineering/server-core'
import { FullTextIndexPipeline } from '../indexer/indexer'

describe('fulltext push errors', () => {
  const ctx = new MeasureMetricsContext('push-errors', {})
  const testClass = 'test:class:Doc' as Ref<Class<Doc>>
  const domain = 'test' as Domain
  const control = { pause: () => {}, heartbeat: async () => {} }
  const docs = ['a', 'b', 'c'].map((id) => ({ _id: id, _class: testClass, space: core.space.Workspace })) as Doc[]

  const updateMany = jest.fn()
  const index = jest.fn()
  const find = jest.fn()
  const close = jest.fn()
  let pipeline: FullTextIndexPipeline

  beforeEach(() => {
    jest.clearAllMocks()
    updateMany.mockResolvedValue([])
    index.mockResolvedValue({})
    close.mockResolvedValue(undefined)
    let loaded = false
    find.mockImplementation(async () => {
      if (loaded) return []
      loaded = true
      return docs
    })
    const hierarchy = {
      tx: () => {},
      findDomain: () => domain,
      getClassifierProp: () => true,
      hasClass: () => true,
      classHierarchyMixin: () => undefined
    } as unknown as Hierarchy
    pipeline = new FullTextIndexPipeline(
      { updateMany, index } as unknown as FullTextAdapter,
      { rawFind: () => ({ find, close }) } as unknown as DbAdapter,
      hierarchy,
      { uuid: 'workspace' as WorkspaceUuid, url: 'workspace' },
      ctx,
      { findAllSync: () => [] } as unknown as ModelDb,
      {} as unknown as StorageAdapter,
      {} as unknown as ContentTextAdapter,
      () => {}
    )
    // Only delivery to the index is tested here
    jest.spyOn(pipeline, 'indexDocuments').mockImplementation(async (_ctx, _class, values, pushQueue) => {
      for (const doc of values) {
        await pushQueue.push({ id: doc._id, _class: [doc._class], space: doc.space } as any)
      }
    })
  })

  afterEach(() => {
    pipeline.cancel()
  })

  it('reindex succeeds when documents are stored', async () => {
    await pipeline.reindex(ctx, domain, [testClass], control)

    expect(updateMany).toHaveBeenCalledTimes(1)
    expect(index).toHaveBeenCalledTimes(0)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('reindex succeeds when documents are stored one by one after a failed bulk', async () => {
    updateMany.mockRejectedValue(new Error('bulk failed'))

    await pipeline.reindex(ctx, domain, [testClass], control)

    expect(index).toHaveBeenCalledTimes(docs.length)
  })

  it('reindex fails when documents are not stored', async () => {
    const reason = Object.assign(new Error('connect ECONNREFUSED'), { name: 'ConnectionError' })
    updateMany.mockRejectedValue(reason)
    index.mockRejectedValue(reason)

    let error: any
    await pipeline.reindex(ctx, domain, [testClass], control).catch((err) => {
      error = err
    })

    expect(error?.name).toBe('FulltextPushError')
    expect(error?.failed).toBe(docs.length)
    expect(error?.cause).toBe(reason)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('reindex fails when documents could not be loaded', async () => {
    const reason = new Error('database is not available')
    find.mockRejectedValue(reason)

    let error: any
    await pipeline.reindex(ctx, domain, [testClass], control).catch((err) => {
      error = err
    })

    expect(error).toBe(reason)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('transactions fail when documents are not stored', async () => {
    updateMany.mockRejectedValue(new Error('bulk failed'))
    index.mockRejectedValue(new Error('index failed'))
    const create = new TxFactory(core.account.System).createTxCreateDoc(testClass, core.space.Workspace, {})

    let error: any
    await pipeline.processTransactions(ctx, [create], control).catch((err) => {
      error = err
    })

    expect(error?.name).toBe('FulltextPushError')
    expect(error?.failed).toBe(1)
  })
})
