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
  type AnyAttribute,
  type Class,
  type CompoundIdentifier,
  type CustomSequence,
  type Data,
  type Doc,
  type FieldFormula,
  type FormulaValue,
  type MeasureContext,
  type Mixin,
  type Ref,
  type SessionData,
  type Tx,
  type TxCUD,
  type TxCreateDoc,
  type TxMixin,
  type TxResult,
  type TxUpdateDoc,
  clone,
  compileFieldFormulas,
  compileIdentifierFormat,
  formulaType,
  formulaValue,
  getObjectValue,
  isOperator,
  setObjectValue,
  TxFactory,
  TxProcessor
} from '@hcengineering/core'
import {
  BaseMiddleware,
  isFieldRecalculation,
  markFieldRecalculation,
  type Middleware,
  type MiddlewareCreator,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import { createHash } from 'node:crypto'
import { getVersionSources } from './versioning'

const COUNTER_NAMESPACE = 'compound-identifier.counter'
const CLAIM_NAMESPACE = 'compound-identifier.claim'
const MAX_ID_ATTEMPTS = 50

interface GeneratedFields {
  identifiers: boolean
  formulas: string[]
}

/** Serializes generated field writes and releases document locks after persistence. */
export function createGeneratedFieldMiddlewares (): {
  generate: MiddlewareCreator
  afterWrite: MiddlewareCreator
} {
  const releases = new WeakMap<Tx[], () => void>()
  return {
    generate: async (ctx, context, next) => new GeneratedFieldsMiddleware(context, next, releases),
    afterWrite: async (ctx, context, next) => new ReleaseGeneratedFieldWrites(context, next, releases)
  }
}

class GeneratedFieldsMiddleware extends BaseMiddleware {
  private readonly pendingWrites = new Map<Ref<Doc>, Promise<void>>()

  constructor (
    context: PipelineContext,
    next: Middleware | undefined,
    private readonly releases: WeakMap<Tx[], () => void>
  ) {
    super(context, next)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    const hierarchy = this.context.hierarchy
    const candidates = new Map<Ref<AnyAttribute>, AnyAttribute>()
    const work = new Set<Ref<Doc>>()
    const project = new Set<Ref<Doc>>()
    const lastWrites = new Map<Ref<Doc>, Tx>()
    const requests = new Map<Ref<Doc>, TxCUD<Doc>>()
    const generatedClasses = new Map<Ref<Class<Doc>>, GeneratedFields>()

    const classFields = (clazz: Ref<Class<Doc>>): GeneratedFields => {
      const cached = generatedClasses.get(clazz)
      if (cached !== undefined) return cached
      const fields: GeneratedFields = { identifiers: false, formulas: [] }
      if (hierarchy.hasClass(clazz)) {
        const formulas = new Set<string>()
        for (const owner of [clazz, ...hierarchy.getAllPossibleMixins(clazz)]) {
          for (const attr of hierarchy.getAllAttributes(owner).values()) {
            if (attr.identifierFormat != null) fields.identifiers = true
            if (attr.formula != null) formulas.add(this.fieldPath(attr))
          }
        }
        fields.formulas = [...formulas]
      }
      generatedClasses.set(clazz, fields)
      return fields
    }

    for (const tx of txes) {
      if (!TxProcessor.isExtendsCUD(tx._class)) continue
      const cud = tx as TxCUD<Doc>
      if (isFieldRecalculation(tx)) {
        requests.set(cud.objectId, cud)
        work.add(cud.objectId)
        project.add(cud.objectId)
        continue
      }
      lastWrites.set(cud.objectId, tx)
      if (cud.objectClass === core.class.Attribute) {
        const attribute = this.attributeAfter(tx, candidates)
        if (attribute !== undefined) candidates.set(attribute._id, attribute)
        continue
      }
      const operations =
        tx._class === core.class.TxUpdateDoc
          ? ((tx as TxUpdateDoc<Doc>).operations as { _class?: Ref<Class<Doc>> })
          : undefined
      const newClass = operations?._class
      const fields = classFields(cud.objectClass)
      const changed = newClass === undefined ? undefined : classFields(newClass)
      const identifiers = fields.identifiers || changed?.identifiers === true
      const formulas = changed === undefined ? fields.formulas : [...fields.formulas, ...changed.formulas]
      if (identifiers || formulas.length > 0) work.add(cud.objectId)
      if (identifiers || touchesFormula(cud, formulas)) project.add(cud.objectId)
    }

    this.validateAttributes(candidates)
    if (work.size === 0) return await this.provideTx(ctx, txes)

    const release = await this.lockWrites(work)
    try {
      const versions = getVersionSources(txes)
      const documents = new Map<Ref<Doc>, Doc | undefined>()
      const originals = new Map<Ref<Doc>, Doc | undefined>()
      const writes: Tx[] = []
      for (const tx of txes) {
        if (isFieldRecalculation(tx)) continue
        writes.push(tx)
        if (!TxProcessor.isExtendsCUD(tx._class)) continue
        const cud = tx as TxCUD<Doc>
        if (!project.has(cud.objectId)) continue
        if (tx._class === core.class.TxRemoveDoc) {
          documents.set(cud.objectId, undefined)
          continue
        }
        const before = documents.has(cud.objectId)
          ? documents.get(cud.objectId)
          : tx._class === core.class.TxCreateDoc
            ? undefined
            : await this.load(ctx, cud.objectClass, cud.objectId)
        const after = this.apply(cud, before)
        if (after === undefined) continue
        if (!originals.has(cud.objectId)) originals.set(cud.objectId, before)
        if (lastWrites.get(cud.objectId) === tx) {
          const changes = await this.generateIdentifiers(
            ctx,
            cud,
            originals.get(cud.objectId),
            after,
            versions.get(cud.objectId)
          )
          this.writeChanges(cud, after, changes, writes)
        }
        documents.set(cud.objectId, after)
      }

      for (const [id, request] of requests) {
        // Read under the same lock as source writes so an older event cannot write an older result.
        const doc = documents.has(id) ? documents.get(id) : await this.load(ctx, request.objectClass, id)
        if (doc !== undefined) this.writeCalculatedFields(request, doc, writes)
      }
      if (writes.length === 0) return {}
      this.releases.set(writes, release)
      return await this.provideTx(ctx, writes)
    } finally {
      release()
    }
  }

  private async lockWrites (ids: Set<Ref<Doc>>): Promise<() => void> {
    const predecessors = [...ids].map((id) => this.pendingWrites.get(id)).filter((pending) => pending !== undefined)
    let release: () => void = () => {}
    const completion = new Promise<void>((resolve) => {
      release = resolve
    })
    for (const id of ids) this.pendingWrites.set(id, completion)
    await Promise.all(predecessors)
    return () => {
      for (const id of ids) {
        if (this.pendingWrites.get(id) === completion) this.pendingWrites.delete(id)
      }
      release()
    }
  }

  private async load<T extends Doc>(
    ctx: MeasureContext<SessionData>,
    clazz: Ref<Class<T>>,
    id: Ref<T>
  ): Promise<T | undefined> {
    const domain = this.context.hierarchy.getDomain(clazz)
    const adapter = this.context.adapterManager?.getAdapter(domain, false)
    const [doc] =
      adapter === undefined ? await this.findAll<Doc>(ctx, clazz, { _id: id }) : await adapter.load(ctx, domain, [id])
    return doc as T | undefined
  }

  private attributeAfter (tx: Tx, pending: Map<Ref<AnyAttribute>, AnyAttribute>): AnyAttribute | undefined {
    if (tx._class === core.class.TxCreateDoc) return TxProcessor.createDoc2Doc(tx as TxCreateDoc<AnyAttribute>)
    if (tx._class !== core.class.TxUpdateDoc) return
    const update = tx as TxUpdateDoc<AnyAttribute>
    const before = pending.get(update.objectId) ?? this.context.modelDb.findObject(update.objectId)
    if (before === undefined) return
    const operations = update.operations
    if (!TxProcessor.hasUpdate(operations, 'formula') && !TxProcessor.hasUpdate(operations, 'identifierFormat')) return
    return TxProcessor.updateDoc2Doc(clone(before), update)
  }

  private validateAttributes (candidates: Map<Ref<AnyAttribute>, AnyAttribute>): void {
    const hierarchy = this.context.hierarchy
    for (const attr of candidates.values()) {
      if (!hasGeneratedValue(attr)) continue
      if (attr.identifierFormat != null && attr.type._class !== core.class.TypeIdentifier) {
        throw new Error('A compound identifier requires an Identifier field')
      }
      if (!hierarchy.hasClass(attr.attributeOf)) continue
      const attrs = hierarchy.getAllAttributes(attr.attributeOf)
      for (const candidate of candidates.values()) {
        if (candidate.attributeOf === attr.attributeOf) attrs.set(candidate.name, candidate)
      }
      if (attr.formula != null) compileFieldFormulas(attrs)
      if (attr.identifierFormat != null) {
        compileIdentifierFormat(attr.identifierFormat, (name) => isIdentifierSource(name, attrs))
      }
    }
  }

  private apply (tx: TxCUD<Doc>, before: Doc | undefined): Doc | undefined {
    if (tx._class === core.class.TxCreateDoc) return TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>)
    if (before === undefined) return
    const doc = clone(before)
    if (tx._class === core.class.TxUpdateDoc) TxProcessor.updateDoc2Doc(doc, tx as TxUpdateDoc<Doc>)
    if (tx._class === core.class.TxMixin) TxProcessor.updateMixin4Doc(doc, tx as TxMixin<Doc, Doc>)
    return doc
  }

  private fieldPath (attr: AnyAttribute): string {
    return this.context.hierarchy.isMixin(attr.attributeOf) ? `${attr.attributeOf}.${attr.name}` : attr.name
  }

  private fieldScopes (doc: Doc): Array<{ attributes: Map<string, AnyAttribute>, owned: AnyAttribute[] }> {
    const hierarchy = this.context.hierarchy
    return [doc._class, ...hierarchy.findAllMixins(doc)].map((owner) => {
      const attributes = hierarchy.getAllAttributes(owner)
      const owned = [...attributes.values()].filter((attr) =>
        owner === doc._class ? !hierarchy.isMixin(attr.attributeOf) : attr.attributeOf === owner
      )
      return { attributes, owned }
    })
  }

  private readFields (
    doc: Doc,
    attrs: Map<string, AnyAttribute>,
    values: Map<string, FormulaValue | undefined>,
    allFormulas: boolean
  ): (name: string) => FormulaValue | undefined {
    const formulas = allFormulas ? compileFieldFormulas(attrs, true) : new Map<string, FieldFormula>()
    const read = (name: string): FormulaValue | undefined => {
      if (name === '_class') return doc._class
      const attr = attrs.get(name)
      if (attr === undefined) return
      if (attr.formula == null) return formulaValue(getObjectValue(this.fieldPath(attr), doc))
      if (values.has(name)) return values.get(name)
      if (!allFormulas && !formulas.has(name)) {
        for (const [key, formula] of compileFieldFormulas(attrs, true, [name])) formulas.set(key, formula)
      }
      const value = formulas.get(name)?.evaluate(read)
      values.set(name, value)
      return value
    }
    return read
  }

  private setChange (
    doc: Doc,
    changes: Map<string, FormulaValue | null>,
    attr: AnyAttribute,
    value: FormulaValue | null
  ): void {
    const path = this.fieldPath(attr)
    const current = getObjectValue(path, doc)
    if (current === value || (current === undefined && value === null)) changes.delete(path)
    else changes.set(path, value)
  }

  private async generateIdentifiers (
    ctx: MeasureContext<SessionData>,
    tx: TxCUD<Doc>,
    before: Doc | undefined,
    after: Doc,
    versionSource: Doc | undefined
  ): Promise<Map<string, FormulaValue | null>> {
    const changes = new Map<string, FormulaValue | null>()
    const scopes = this.fieldScopes(after)
    const readPrevious = (doc: Doc | undefined, attr: AnyAttribute): FormulaValue | undefined =>
      doc === undefined ? undefined : formulaValue(getObjectValue(this.fieldPath(attr), doc))

    for (const { owned } of scopes) {
      for (const attr of owned) {
        if (attr.formula != null) this.setChange(after, changes, attr, readPrevious(before, attr) ?? null)
      }
    }
    for (const { attributes, owned } of scopes) {
      for (const attr of owned) {
        if (attr.identifierFormat == null || attr.type._class !== core.class.TypeIdentifier) continue
        const assigned = readPrevious(before ?? versionSource, attr)
        if (typeof assigned === 'string' && assigned.length > 0) {
          this.setChange(after, changes, attr, assigned)
          continue
        }

        const evaluated = new Map<string, FormulaValue | undefined>()
        const read = this.readFields(after, attributes, evaluated, false)
        let ready: CompoundIdentifier | undefined
        try {
          ready = compileIdentifierFormat(attr.identifierFormat, (name) => isIdentifierSource(name, attributes))(read)
        } catch {
          // A previously valid format can lose a source field when its schema changes.
        }
        if (ready === undefined) {
          this.setChange(after, changes, attr, null)
          continue
        }
        const id = await this.allocate(ctx, tx, attr, ready)
        this.setChange(after, changes, attr, id)
        // Store only the formulas used to issue this identifier with the same card write.
        for (const [name, value] of evaluated) {
          const input = attributes.get(name)
          if (input !== undefined) this.setChange(after, changes, input, value ?? null)
        }
      }
    }
    for (const [path, value] of changes) setObjectValue(path, after, value)
    return changes
  }

  private writeCalculatedFields (request: TxCUD<Doc>, doc: Doc, writes: Tx[]): void {
    const changes = new Map<string, FormulaValue | null>()
    for (const { attributes, owned } of this.fieldScopes(doc)) {
      if (!owned.some((attr) => attr.formula != null)) continue
      const read = this.readFields(doc, attributes, new Map(), true)
      for (const attr of owned) {
        if (attr.formula != null) this.setChange(doc, changes, attr, read(attr.name) ?? null)
      }
    }
    if (changes.size === 0) return

    const factory = new TxFactory(request.modifiedBy, true)
    const update = factory.createTxUpdateDoc(
      doc._class,
      doc.space,
      doc._id,
      {},
      false,
      Math.max(doc.modifiedOn, Date.now())
    )
    const updates: Tx[] = []
    this.writeChanges(update, doc, changes, updates)
    if (Object.keys(update.operations).length > 0) updates.unshift(update)
    for (const tx of updates) markFieldRecalculation(tx)
    writes.push(...updates)
  }

  private writeChanges (tx: TxCUD<Doc>, after: Doc, changes: Map<string, FormulaValue | null>, writes: Tx[]): void {
    if (changes.size === 0) return
    if (tx._class === core.class.TxCreateDoc) {
      const create = tx as TxCreateDoc<Doc>
      const keys = new Set([...changes.keys()].map((path) => path.split('.', 1)[0]))
      for (const key of keys) Object.assign(create.attributes, { [key]: getObjectValue(key, after) })
    } else {
      const groups = new Map<Ref<Mixin<Doc>> | undefined, Record<string, FormulaValue | null>>()
      for (const [path, value] of changes) {
        const separator = path.indexOf('.')
        const mixin = separator === -1 ? undefined : (path.slice(0, separator) as Ref<Mixin<Doc>>)
        const values = groups.get(mixin) ?? {}
        values[path.slice(separator + 1)] = value
        groups.set(mixin, values)
      }
      const factory = new TxFactory(tx.modifiedBy, true)
      for (const [mixin, values] of groups) {
        if (mixin === undefined) {
          if (tx._class === core.class.TxUpdateDoc) {
            this.assign((tx as TxUpdateDoc<Doc>).operations, values)
          } else {
            writes.push(factory.createTxUpdateDoc(after._class, after.space, after._id, values, false, tx.modifiedOn))
          }
        } else {
          const mix = tx._class === core.class.TxMixin ? (tx as TxMixin<Doc, Doc>) : undefined
          // Keep the empty tag-added transaction observed by processes.
          if (mix?.mixin === mixin && Object.keys(mix.attributes).length > 0) {
            this.assign(mix.attributes, values)
          } else {
            writes.push(factory.createTxMixin(after._id, after._class, after.space, mixin, values, tx.modifiedOn))
          }
        }
      }
    }
  }

  private assign (operations: object, values: Record<string, unknown>): void {
    if (isOperator(operations)) {
      const { $set } = operations as { $set?: Record<string, unknown> }
      Object.assign(operations, { $set: { ...$set, ...values } })
    } else {
      Object.assign(operations, values)
    }
  }

  private async allocate (
    ctx: MeasureContext<SessionData>,
    tx: TxCUD<Doc>,
    attr: AnyAttribute,
    format: CompoundIdentifier
  ): Promise<string> {
    const scope = JSON.stringify(format.group)
    const factory = new TxFactory(tx.modifiedBy, true)
    const counter = await this.getOrCreateSequence(ctx, factory, COUNTER_NAMESPACE, attr._id, scope, scope)
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
      const inc = factory.createTxUpdateDoc(counter._class, counter.space, counter._id, { $inc: { sequence: 1 } }, true)
      const result = await this.provideTx(ctx, [inc])
      const retrieved = (Array.isArray(result) ? result[0] : result) as
        (TxResult & { object?: CustomSequence }) | undefined
      const next = retrieved?.object?.sequence
      if (next === undefined || !Number.isSafeInteger(next) || next < 1) {
        throw new Error('Cannot increment identifier counter')
      }
      const value = format.render(next)
      const occupied = await this.findAll(ctx, attr.attributeOf, { [attr.name]: value }, { limit: 1 })
      if (occupied.length !== 0) continue
      const claim = await this.getOrCreateSequence(ctx, factory, CLAIM_NAMESPACE, attr._id, value, tx.objectId)
      if (claim.scope === tx.objectId) return value
    }
    throw new Error('Cannot allocate a unique compound identifier')
  }

  private async getOrCreateSequence (
    ctx: MeasureContext<SessionData>,
    factory: TxFactory,
    namespace: string,
    field: string,
    key: string,
    scope: string
  ): Promise<CustomSequence> {
    const id = createHash('sha256')
      .update(JSON.stringify([namespace, field, key]))
      .digest('hex') as Ref<CustomSequence>
    const existing = await this.load(ctx, core.class.CustomSequence, id)
    if (existing !== undefined) return existing
    const data: Data<CustomSequence> = {
      namespace,
      scope,
      prefix: field,
      attachedTo: core.class.CustomSequence,
      sequence: 0
    }
    const create = factory.createTxCreateDoc(core.class.CustomSequence, core.space.Workspace, data, id)
    try {
      await this.provideTx(ctx, [create])
      return TxProcessor.createDoc2Doc(create)
    } catch (error) {
      const concurrent = await this.load(ctx, core.class.CustomSequence, id)
      if (concurrent === undefined) throw error
      return concurrent
    }
  }
}

class ReleaseGeneratedFieldWrites extends BaseMiddleware {
  constructor (
    context: PipelineContext,
    next: Middleware | undefined,
    private readonly releases: WeakMap<Tx[], () => void>
  ) {
    super(context, next)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    this.releases.get(txes)?.()
    return await this.provideTx(ctx, txes)
  }
}

function hasGeneratedValue (attr: AnyAttribute): boolean {
  return attr.formula != null || attr.identifierFormat != null
}

function touchesFormula (tx: TxCUD<Doc>, formulas: string[]): boolean {
  if (formulas.length === 0 || tx._class === core.class.TxRemoveDoc) return false
  const mix = tx._class === core.class.TxMixin ? (tx as TxMixin<Doc, Doc>) : undefined
  const raw =
    tx._class === core.class.TxUpdateDoc ? (tx as TxUpdateDoc<Doc>).operations : (tx as TxCreateDoc<Doc>).attributes
  const operations = raw as Record<string, unknown>
  const rename = Object.values((operations.$rename ?? {}) as Record<string, string>)
  return formulas.some((path) => {
    const prefix = mix !== undefined ? `${mix.mixin}.` : ''
    if (!path.startsWith(prefix)) return false
    const key = path.slice(prefix.length)
    const root = key.split('.', 1)[0]
    return (
      TxProcessor.hasUpdate(operations, root) ||
      TxProcessor.hasUpdate(operations, key) ||
      rename.includes(key) ||
      rename.includes(root)
    )
  })
}

function isIdentifierSource (name: string, attrs: Map<string, AnyAttribute>): boolean {
  const attr = attrs.get(name)
  return name === '_class' || (attr !== undefined && formulaType(attr.type) !== undefined)
}
