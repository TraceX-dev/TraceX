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
  DOMAIN_RELATION,
  Hierarchy,
  MeasureMetricsContext,
  TxFactory,
  TxProcessor,
  toFindResult,
  type Association,
  type Data,
  type Doc,
  type DocumentQuery,
  type MeasureContext,
  type Ref,
  type Relation,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type TxRemoveDoc
} from '@hcengineering/core'
import platform from '@hcengineering/platform'
import type { DBAdapterManager, DbAdapter, Middleware, PipelineContext } from '@hcengineering/server-core'
import { createRelationValidationMiddlewares } from '../relation-validation'

function createRelation (source: string, target: string, type = 'cards', derived = false): TxCreateDoc<Relation> {
  const association = `test:association:${type}` as Ref<Association>
  const data: Data<Relation> = { association, docA: source as Ref<Doc>, docB: target as Ref<Doc> }
  return new TxFactory(core.account.System, derived).createTxCreateDoc<Relation>(
    association,
    core.space.Workspace,
    data
  )
}

async function setup (initial: TxCreateDoc<Relation>[] = []): Promise<{
  apply: (txes: Tx[]) => ReturnType<Middleware['tx']>
  write: jest.Mock
  runTriggers: jest.Mock
}> {
  const committed = new Map(initial.map((tx) => [tx.objectId, TxProcessor.createDoc2Doc(tx)]))
  const findAll = jest.fn(async (_ctx, _class, query: DocumentQuery<Relation>) => {
    const source = query.docA
    return toFindResult(
      [...committed.values()].filter(
        (rel) => rel.association === query.association && typeof source === 'object' && source.$in?.includes(rel.docA)
      )
    )
  })
  const adapter: Partial<DbAdapter> = {
    findAll: findAll as DbAdapter['findAll']
  }
  const adapterManager: Pick<DBAdapterManager, 'getAdapter'> = {
    getAdapter: () => adapter as DbAdapter
  }
  const hierarchy = new Hierarchy()
  jest.spyOn(hierarchy, 'findDomain').mockReturnValue(DOMAIN_RELATION)
  const context: Partial<PipelineContext> = { hierarchy, adapterManager: adapterManager as DBAdapterManager }
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const { validate, afterWrite } = createRelationValidationMiddlewares()
  const release = await afterWrite(ctx, context as PipelineContext, undefined)
  if (release === undefined) throw new Error('Relation write middleware is missing')
  const write = jest.fn(async (txes: Tx[]) => {
    for (const tx of txes) {
      if (tx._class === core.class.TxCreateDoc) {
        const create = tx as TxCreateDoc<Relation>
        committed.set(create.objectId, TxProcessor.createDoc2Doc(create))
      } else if (tx._class === core.class.TxRemoveDoc) {
        committed.delete((tx as TxRemoveDoc<Relation>).objectId)
      }
    }
  })
  const runTriggers = jest.fn(async () => {})
  const next: Pick<Middleware, 'tx'> = {
    tx: async (ctx, txes) => {
      await write(txes)
      await release.tx(ctx, txes)
      await runTriggers()
      return {}
    }
  }
  const middleware = await validate(ctx, context as PipelineContext, next as Middleware)
  if (middleware === undefined) throw new Error('Relation validation middleware is missing')
  return { apply: async (txes) => await middleware.tx(ctx, txes), write, runTriggers }
}

describe('relation validation middleware', () => {
  const badRequest = { status: { code: platform.status.BadRequest } }

  it.each([false, true])('rejects a self-relation (derived: %s)', async (derived) => {
    const { apply, write } = await setup()

    await expect(apply([createRelation('a', 'a', 'cards', derived)])).rejects.toMatchObject(badRequest)

    expect(write).not.toHaveBeenCalled()
  })

  it('rejects a relation that closes a path through stored relations', async () => {
    const { apply, write } = await setup([createRelation('a', 'b'), createRelation('b', 'c')])

    await expect(apply([createRelation('c', 'a')])).rejects.toMatchObject(badRequest)

    expect(write).not.toHaveBeenCalled()
  })

  it('checks relations created together before writing any of them', async () => {
    const { apply, write } = await setup()

    await expect(
      apply([createRelation('b', 'c'), createRelation('a', 'b'), createRelation('c', 'a')])
    ).rejects.toMatchObject(badRequest)

    expect(write).not.toHaveBeenCalled()
  })

  it('keeps different associations independent', async () => {
    const { apply, write } = await setup([createRelation('a', 'b', 'other')])
    const tx = createRelation('b', 'a')

    await apply([tx])

    expect(write).toHaveBeenCalledWith([tx])
  })

  it('allows replacing a relation with its inverse in one batch', async () => {
    const existing = createRelation('a', 'b')
    const { apply, write } = await setup([existing])
    const remove = new TxFactory(core.account.System).createTxRemoveDoc(
      existing.objectClass,
      existing.objectSpace,
      existing.objectId
    )
    const create = createRelation('b', 'a')

    await apply([create, remove])

    expect(write).toHaveBeenCalledWith([create, remove])
  })

  it('checks concurrent writers against the committed graph', async () => {
    const { apply, write } = await setup()
    const first = createRelation('a', 'b')
    const second = createRelation('b', 'a')

    const results = await Promise.allSettled([apply([first]), apply([second])])

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    expect(write.mock.calls).toEqual([[[first]]])
  })

  it('releases the lock after storage before a trigger writes to the same association', async () => {
    const { apply, runTriggers, write } = await setup()
    const parent = createRelation('a', 'b')
    const child = createRelation('b', 'c', 'cards', true)
    runTriggers.mockImplementationOnce(async () => await apply([child]))

    await apply([parent])

    expect(write.mock.calls).toEqual([[[parent]], [[child]]])
  })

  it('releases the lock when persistence fails before reaching the release middleware', async () => {
    const { apply, write } = await setup()
    write.mockRejectedValueOnce(new Error('write failed'))
    await expect(apply([createRelation('a', 'b')])).rejects.toThrow('write failed')

    await expect(apply([createRelation('b', 'a')])).resolves.toEqual({})
  })
})
