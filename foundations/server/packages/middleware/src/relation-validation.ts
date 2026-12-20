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
  groupByArray,
  type Association,
  type Doc,
  type MeasureContext,
  type Ref,
  type Relation,
  type SessionData,
  type Tx,
  type TxCUD,
  type TxCreateDoc
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status, unknownError } from '@hcengineering/platform'
import {
  BaseMiddleware,
  type DBAdapterManager,
  type Middleware,
  type MiddlewareCreator,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'

/**
 * Install `validate` before transaction logging and `afterWrite` just after domain persistence.
 * @public
 */
export function createRelationValidationMiddlewares (): {
  validate: MiddlewareCreator
  afterWrite: MiddlewareCreator
} {
  const releases = new WeakMap<Tx[], () => void>()
  return {
    validate: async (ctx, context, next) => {
      if (context.adapterManager === undefined) {
        throw new PlatformError(unknownError('Adapter manager should be specified'))
      }
      return new RelationValidationMiddleware(context, next, context.adapterManager, releases)
    },
    afterWrite: async (ctx, context, next) => new ReleaseRelationWritesMiddleware(context, next, releases)
  }
}

class RelationValidationMiddleware extends BaseMiddleware {
  private readonly pendingWrites = new Map<Ref<Association>, Promise<void>>()

  constructor (
    context: PipelineContext,
    next: Middleware | undefined,
    private readonly adapterManager: DBAdapterManager,
    private readonly releases: WeakMap<Tx[], () => void>
  ) {
    super(context, next)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    const creates: TxCreateDoc<Relation>[] = []
    const removals = new Set<Ref<Doc>>()
    for (const tx of txes) {
      if (tx._class !== core.class.TxCreateDoc && tx._class !== core.class.TxRemoveDoc) continue
      const { objectClass, objectId } = tx as TxCUD<Doc>
      if (this.context.hierarchy.findDomain(objectClass) !== DOMAIN_RELATION) continue
      if (tx._class === core.class.TxRemoveDoc) {
        removals.add(objectId)
        continue
      }
      const create = tx as TxCreateDoc<Relation>
      const { docA, docB } = create.attributes
      if (typeof docA === 'string' && docA === docB) throw relationCycleError()
      creates.push(create)
    }

    const survivingCreates = creates.filter((tx) => !removals.has(tx.objectId))
    if (survivingCreates.length === 0) return await this.provideTx(ctx, txes)

    const byAssociation = groupByArray(survivingCreates, (tx) => tx.attributes.association)
    const release = await this.lockWrites([...byAssociation.keys()])
    const completeWrite = (): void => {
      if (this.releases.get(txes) !== completeWrite) return
      this.releases.delete(txes)
      release()
    }
    this.releases.set(txes, completeWrite)
    try {
      for (const [association, creates] of byAssociation) {
        await this.checkCycles(ctx, association, creates, removals)
      }
      return await this.provideTx(ctx, txes)
    } finally {
      completeWrite()
    }
  }

  private async lockWrites (associations: Ref<Association>[]): Promise<() => void> {
    const previous = associations.map((id) => this.pendingWrites.get(id)).filter((pending) => pending !== undefined)
    let release: () => void = () => {}
    const completion = new Promise<void>((resolve) => {
      release = resolve
    })
    for (const id of associations) this.pendingWrites.set(id, completion)
    await Promise.all(previous)
    return () => {
      for (const id of associations) {
        if (this.pendingWrites.get(id) === completion) this.pendingWrites.delete(id)
      }
      release()
    }
  }

  private async checkCycles (
    ctx: MeasureContext<SessionData>,
    association: Ref<Association>,
    creates: TxCreateDoc<Relation>[],
    removals: Set<Ref<Doc>>
  ): Promise<void> {
    const adapter = this.adapterManager.getAdapter(DOMAIN_RELATION, false)
    const pending = groupByArray(creates, (tx) => tx.attributes.docA)
    const outgoing = new Map<Ref<Doc>, Ref<Doc>[]>()

    for (const create of creates) {
      const { docA, docB } = create.attributes
      // The new edge closes a cycle if its destination can already reach its source.
      const visited = new Set<Ref<Doc>>()
      let frontier = [docB]
      while (frontier.length > 0) {
        if (frontier.includes(docA)) throw relationCycleError()

        const missing = frontier.filter((id) => !outgoing.has(id))
        if (missing.length > 0) {
          for (const id of missing) outgoing.set(id, pending.get(id)?.map((tx) => tx.attributes.docB) ?? [])
          const existing = await adapter.findAll(
            ctx,
            core.class.Relation,
            { association, docA: { $in: missing } },
            { projection: { _id: 1, docA: 1, docB: 1 }, unsecured: true }
          )
          for (const relation of existing) {
            if (!removals.has(relation._id)) outgoing.get(relation.docA)?.push(relation.docB)
          }
        }

        for (const id of frontier) visited.add(id)
        const next = new Set<Ref<Doc>>()
        for (const id of frontier) {
          for (const target of outgoing.get(id) ?? []) {
            if (!visited.has(target)) next.add(target)
          }
        }
        frontier = [...next]
      }
    }
  }
}

class ReleaseRelationWritesMiddleware extends BaseMiddleware {
  constructor (
    context: PipelineContext,
    next: Middleware | undefined,
    private readonly releases: WeakMap<Tx[], () => void>
  ) {
    super(context, next)
  }

  override tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    this.releases.get(txes)?.()
    return this.provideTx(ctx, txes)
  }
}

function relationCycleError (): PlatformError<Record<string, never>> {
  return new PlatformError(new Status(Severity.ERROR, platform.status.BadRequest, {}))
}
