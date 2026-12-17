//
// Copyright © 2025 Hardcore Engineering Inc.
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
  type MeasureContext,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type TxUpdateDoc,
  getObjectValue,
  TxFactory,
  type TypeIdentifier,
  type TxMixin
} from '@hcengineering/core'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import { getVersionSources } from './versioning'

/**
 * @public
 */
export class IdentifierMiddleware extends BaseMiddleware implements Middleware {
  private constructor (context: PipelineContext, next?: Middleware) {
    super(context, next)
  }

  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<IdentifierMiddleware> {
    return new IdentifierMiddleware(context, next)
  }

  async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    const versions = getVersionSources(txes)
    for (const tx of txes) {
      if (isTargetTx(tx)) {
        if (tx._class === core.class.TxUpdateDoc) {
          await this.setIdentifiersInUpdate(ctx, tx as TxUpdateDoc<Doc>)
        } else {
          const write = tx as TxCreateDoc<Doc> | TxMixin<Doc, Doc>
          await this.setIdentifiers(ctx, write, versions.get(write.objectId))
        }
      }
    }
    return await this.provideTx(ctx, txes)
  }

  private async setIdentifiers (
    ctx: MeasureContext<SessionData>,
    tx: TxCreateDoc<Doc> | TxMixin<Doc, Doc>,
    versionSource: Doc | undefined
  ): Promise<void> {
    const mixin = tx._class === core.class.TxMixin ? (tx as TxMixin<Doc, Doc>).mixin : undefined
    const attributes =
      mixin === undefined
        ? this.context.hierarchy.getAllAttributes(tx.objectClass)
        : this.context.hierarchy.getOwnAttributes(mixin)
    const values = tx.attributes as Record<string, unknown>
    for (const { name, type, identifierFormat } of attributes.values()) {
      if (type._class !== core.class.TypeIdentifier || identifierFormat != null) continue
      if (versionSource !== undefined) {
        const inherited = getObjectValue(mixin === undefined ? name : `${mixin}.${name}`, versionSource)
        if (typeof inherited === 'string' && inherited.length > 0) {
          values[name] = inherited
          continue
        }
      }
      if ((values[name] == null && tx._class === core.class.TxCreateDoc) || Object.keys(values).length === 0) {
        const idValue = await this.generateIdentifier(ctx, tx, type as TypeIdentifier)
        if (idValue != null) values[name] = idValue
      }
    }
  }

  private async setIdentifiersInUpdate (ctx: MeasureContext<SessionData>, tx: TxUpdateDoc<Doc>): Promise<void> {
    const operations = tx.operations as Record<string, unknown> & { _class?: Ref<Class<Doc>> }
    const newClass = operations._class
    if (newClass === undefined) {
      return
    }
    const oldClass = tx.objectClass
    const newAttributes = this.context.hierarchy.getAllAttributes(newClass)
    const oldAttributes = this.context.hierarchy.getAllAttributes(oldClass)

    for (const [name, { type, identifierFormat }] of newAttributes) {
      if (type._class !== core.class.TypeIdentifier || identifierFormat != null || operations[name] != null) continue

      const identifier = type as TypeIdentifier
      const oldType = oldAttributes.get(name)?.type
      if (oldType?._class === core.class.TypeIdentifier && (oldType as TypeIdentifier).of === identifier.of) continue

      const idValue = await this.generateIdentifier(ctx, tx, identifier)
      if (idValue != null) operations[name] = idValue
    }
  }

  private async generateIdentifier (
    ctx: MeasureContext<SessionData>,
    tx: Tx,
    type: TypeIdentifier
  ): Promise<string | undefined> {
    if (type.of === undefined) return
    const sequence = (await this.findAll(ctx, core.class.CustomSequence, { _id: type.of }))[0]
    if (sequence === undefined) {
      return undefined
    }
    const factory = new TxFactory(tx.modifiedBy, true)
    const incrementTx = factory.createTxUpdateDoc(
      sequence._class,
      sequence.space,
      sequence._id,
      {
        $inc: { sequence: 1 }
      },
      true
    )
    const incResult = await this.provideTx(ctx, [incrementTx])
    return `${sequence.prefix}-${(incResult as any).object.sequence}`
  }
}

function isTargetTx (tx: Tx): boolean {
  return (
    tx._class === core.class.TxCreateDoc ||
    tx._class === core.class.TxMixin ||
    (tx._class === core.class.TxUpdateDoc && (tx as any).operations._class !== undefined)
  )
}
