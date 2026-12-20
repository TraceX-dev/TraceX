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
  clone,
  type Doc,
  DOMAIN_MODEL,
  groupByArray,
  type Hierarchy,
  isOperator,
  type MeasureContext,
  type SessionData,
  systemAccountUuid,
  type Tx,
  type TxCreateDoc,
  type TxCUD,
  type TxMixin,
  TxProcessor,
  type TxUpdateDoc
} from '@hcengineering/core'
import {
  type AuditEvent,
  BaseMiddleware,
  type MiddlewareCreator,
  recordAuditEvent,
  type TxMiddlewareResult
} from '@hcengineering/server-core'

/**
 * What to audit in transactions of a document. A rule only describes the change: the middleware adds the target,
 * the actor, the workspace and the operation, and publishes the events of a successful write.
 */
export interface TxAuditRule {
  /** `targetType` of the events; `targetId` is the document. */
  targetType: string
  /** Whether the transaction may change what the rule audits. Checked for every transaction: keep it cheap. */
  matches: (tx: TxCUD<Doc>, hierarchy: Hierarchy) => boolean
  /** Events of the change; `before` is undefined for a created document, `after` for a removed or missing one. */
  events: (before: Doc | undefined, after: Doc | undefined) => AuditEvent[]
}

const CHUNK_SIZE = 100

/** Long account lists are split as the bulk permission events are: same operation, `chunkIndex` of `chunkCount`. */
function splitAccounts (event: AuditEvent): AuditEvent[] {
  const added = (event.addedAccounts as string[] | undefined) ?? []
  const removed = (event.removedAccounts as string[] | undefined) ?? []
  const chunkCount = Math.ceil((added.length + removed.length) / CHUNK_SIZE)
  if (chunkCount <= 1) return [event]
  const accounts = [...added, ...removed]
  return Array.from({ length: chunkCount }, (_, chunkIndex) => {
    const start = chunkIndex * CHUNK_SIZE
    const addedAccounts = accounts.slice(start, Math.min(start + CHUNK_SIZE, added.length))
    const removedAccounts = accounts.slice(Math.max(start, added.length), start + CHUNK_SIZE)
    return {
      ...event,
      addedAccounts: addedAccounts.length > 0 ? addedAccounts : undefined,
      removedAccounts: removedAccounts.length > 0 ? removedAccounts : undefined,
      chunkIndex,
      chunkCount
    }
  })
}

/** The document after its transactions, without reading it back from the storage. */
function applyTxes (before: Doc | undefined, txes: Array<TxCUD<Doc>>): Doc | undefined {
  let doc: Doc | undefined = clone(before)
  for (const tx of txes) {
    if (tx._class === core.class.TxCreateDoc) {
      doc = TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>)
    } else if (tx._class === core.class.TxRemoveDoc) {
      doc = undefined
    } else if (doc === undefined) {
      continue
    } else if (tx._class === core.class.TxMixin) {
      const mixin = tx as TxMixin<Doc, Doc>
      TxProcessor.updateMixin4Doc(doc, { ...mixin, attributes: clone(mixin.attributes) })
    } else {
      const { operations } = tx as TxUpdateDoc<Doc>
      // The storage ignores operators of an update that also has plain fields.
      const applied = isOperator(operations)
        ? operations
        : Object.fromEntries(Object.entries(operations).filter(([key]) => !key.startsWith('$')))
      TxProcessor.applyUpdate(doc, clone(applied))
    }
  }
  return doc
}

/**
 * Audits changes of documents by rules. Clients write whole values, so a change is found by comparison with the
 * stored document: must stay below TxOrderingMiddleware, which keeps the document from changing meanwhile, and above
 * the middlewares that write it. Costs one read of every matched document: meant for rare administrative changes.
 * Derived transactions are not audited: the transaction that caused them describes the change.
 */
export class TxAuditMiddleware extends BaseMiddleware {
  private rules: TxAuditRule[] = []

  static create (rules: TxAuditRule[]): MiddlewareCreator {
    return async (ctx, context, next) => {
      const middleware = new TxAuditMiddleware(context, next)
      middleware.rules = rules
      return middleware
    }
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    // Before the write: it changes the stored documents and may merge operations of the transactions.
    const events = await this.collectEvents(ctx, txes)
    const result = await this.provideTx(ctx, txes)
    for (const event of events) {
      // Not awaited: a slow broker must not hold the document or delay the triggers that revoke access.
      // It never rejects, and the publisher waits for pending deliveries on shutdown.
      void recordAuditEvent(ctx, event)
    }
    return result
  }

  private async collectEvents (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<AuditEvent[]> {
    const account = ctx.contextData?.account
    if (account === undefined) return []
    const hierarchy = this.context.hierarchy
    const matched = new Map<TxCUD<Doc>, TxAuditRule[]>()
    for (const tx of txes) {
      if (tx.space === core.space.DerivedTx || !TxProcessor.isExtendsCUD(tx._class)) continue
      const rules = this.rules.filter((rule) => rule.matches(tx as TxCUD<Doc>, hierarchy))
      if (rules.length > 0) matched.set(tx as TxCUD<Doc>, rules)
    }
    if (matched.size === 0) return []

    const isSystem = account.uuid === systemAccountUuid
    const events: AuditEvent[] = []
    try {
      for (const [targetId, docTxes] of groupByArray([...matched.keys()], (tx) => tx.objectId)) {
        const before = await this.loadDoc(ctx, docTxes[0])
        const after = applyTxes(before, docTxes)
        for (const rule of new Set(docTxes.flatMap((tx) => matched.get(tx) ?? []))) {
          for (const change of rule.events(before, after).flatMap(splitAccounts)) {
            events.push({
              ...change,
              targetType: rule.targetType,
              targetId,
              workspaceUuid: this.context.workspace.uuid,
              actorAccountUuid: isSystem ? undefined : account.uuid,
              actorService: isSystem ? ctx.contextData.service : undefined,
              operationId: docTxes[docTxes.length - 1]._id
            })
          }
        }
      }
    } catch (error) {
      // Audit must not change the business outcome.
      ctx.error('Transaction audit failed', {
        workspace: this.context.workspace.uuid,
        errorType: error instanceof Error ? error.name : 'UnknownError'
      })
    }
    return events
  }

  private async loadDoc (ctx: MeasureContext, tx: TxCUD<Doc>): Promise<Doc | undefined> {
    if (tx._class === core.class.TxCreateDoc) return undefined
    const hierarchy = this.context.hierarchy
    const domain = hierarchy.getDomain(tx.objectClass)
    // The model is updated below this middleware, after the write.
    const docs =
      domain === DOMAIN_MODEL
        ? [this.context.modelDb.findObject(tx.objectId)]
        : await this.context.adapterManager?.getAdapter(domain, false).load(ctx, domain, [tx.objectId])
    return docs?.find((doc) => doc !== undefined && hierarchy.isDerived(doc._class, tx.objectClass))
  }
}
