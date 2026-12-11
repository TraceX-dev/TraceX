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

import cardPlugin from '@hcengineering/card'
import contact, { Employee, Person } from '@hcengineering/contact'
import core, {
  type Association,
  type Class,
  type Doc,
  type DocumentQuery,
  type Ref,
  type SortingQuery,
  type Space,
  type Timestamp,
  checkMixinKey,
  getObjectValue,
  matchQuery,
  resultSort
} from '@hcengineering/core'
import process, { Execution, parseContext, processError } from '@hcengineering/process'
import { ProcessControl } from '@hcengineering/server-process'
import { isEmptyMarkup, jsonToMarkup, markupToJSON, markupToText, nodeDoc } from '@hcengineering/text-core'
import { ArrayAverage, ArrayMax, ArrayMin, ArrayProduct, ArraySum } from './aggregate'
import { buildMarkdownTableForRelation } from './table'
import { getContextValue, resolveAttributeId } from './utils'

/** Returns the number of elements, including empty values and duplicates. */
export function ArrayLength (value: unknown): number {
  return Array.isArray(value) ? value.length : 0
}

/** Counts links on the selected side of the current card's association. */
export async function RelationCount (
  value: unknown,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  if (typeof props.association !== 'string' || !['A', 'B'].includes(String(props.direction))) {
    throw processError(process.error.RequiredParamsNotProvided, { params: 'association, direction' })
  }
  const definition = control.client.getModel().findObject(execution.process)
  if (definition === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const association = resolveAttributeId(definition, props.association as Ref<Association>)
  if (control.client.getModel().findObject(association) === undefined) {
    throw processError(process.error.RelationNotExists, {})
  }
  const query = props.direction === 'A' ? { docB: execution.card } : { docA: execution.card }
  const relations = await control.client.findAll(core.class.Relation, { association, ...query })
  return relations.length
}

type RelationAggregateOp = 'sum' | 'avg' | 'min' | 'max' | 'product'
type RelationArithmeticOp = 'multiply' | 'add' | 'subtract' | 'divide'
type RelationOperandSource = 'target' | 'relation'

function isRelationAggregateOp (value: unknown): value is RelationAggregateOp {
  return value === 'sum' || value === 'avg' || value === 'min' || value === 'max' || value === 'product'
}

function isRelationArithmeticOp (value: unknown): value is RelationArithmeticOp {
  return value === 'multiply' || value === 'add' || value === 'subtract' || value === 'divide'
}

function evaluateRelationArithmetic (left: number, right: number, operator: RelationArithmeticOp): number | null {
  switch (operator) {
    case 'multiply':
      return left * right
    case 'add':
      return left + right
    case 'subtract':
      return left - right
    case 'divide':
      return right === 0 ? null : left / right
  }
}

function applyRelationAggregate (values: number[], aggregate: RelationAggregateOp): number | null {
  switch (aggregate) {
    case 'sum':
      return ArraySum(values)
    case 'product':
      return ArrayProduct(values)
    case 'min':
      return ArrayMin(values)
    case 'max':
      return ArrayMax(values)
    case 'avg':
      return ArrayAverage(values)
  }
}

/** Evaluates a per-link numeric expression across an association and aggregates the row results. */
export async function RelationAggregate (
  value: unknown,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<number | null> {
  if (
    typeof props.association !== 'string' ||
    (props.direction !== 'A' && props.direction !== 'B') ||
    (props.leftSource !== 'target' && props.leftSource !== 'relation') ||
    typeof props.leftKey !== 'string' ||
    props.leftKey === '' ||
    (props.rightSource !== 'target' && props.rightSource !== 'relation') ||
    typeof props.rightKey !== 'string' ||
    props.rightKey === '' ||
    !isRelationArithmeticOp(props.operator) ||
    !isRelationAggregateOp(props.aggregate)
  ) {
    throw processError(process.error.RequiredParamsNotProvided, {
      params: 'association, direction, aggregate, leftSource, leftKey, operator, rightSource, rightKey'
    })
  }

  const model = control.client.getModel()
  const definition = model.findObject(execution.process)
  if (definition === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const associationId = resolveAttributeId(definition, props.association as Ref<Association>)
  const assoc = model.findObject(associationId)
  if (assoc === undefined) {
    throw processError(process.error.RelationNotExists, {})
  }

  const direction = props.direction
  const query = direction === 'A' ? { docB: execution.card } : { docA: execution.card }
  const relations = await control.client.findAll(core.class.Relation, { association: assoc._id, ...query })
  if (relations.length === 0) {
    return applyRelationAggregate([], props.aggregate)
  }

  const hierarchy = control.client.getHierarchy()
  const targetClass = direction === 'A' ? assoc.classA : assoc.classB
  const needsTarget = props.leftSource === 'target' || props.rightSource === 'target'
  const docById = new Map<Ref<Doc>, Doc>()
  if (needsTarget) {
    const ids = Array.from(new Set(relations.map((rel) => (direction === 'A' ? rel.docA : rel.docB))))
    const targetDocs = await control.client.findAll(targetClass, { _id: { $in: ids } })
    for (const doc of targetDocs) {
      docById.set(doc._id, doc)
    }
  }

  const resolveKey = (source: RelationOperandSource, rawKey: string): string => {
    const realKey = resolveAttributeId(definition, rawKey)
    const sourceClass = source === 'relation' ? assoc._id : targetClass
    return typeof hierarchy.hasClass !== 'function' || hierarchy.hasClass(sourceClass)
      ? checkMixinKey(realKey, sourceClass, hierarchy)
      : realKey
  }

  const leftKey = resolveKey(props.leftSource, props.leftKey)
  const rightKey = resolveKey(props.rightSource, props.rightKey)

  const rowValues: number[] = []
  for (const rel of relations) {
    const targetDoc = needsTarget ? docById.get(direction === 'A' ? rel.docA : rel.docB) : undefined
    const leftVal =
      props.leftSource === 'relation'
        ? getObjectValue(leftKey, rel)
        : targetDoc !== undefined
          ? getObjectValue(leftKey, targetDoc)
          : undefined
    const rightVal =
      props.rightSource === 'relation'
        ? getObjectValue(rightKey, rel)
        : targetDoc !== undefined
          ? getObjectValue(rightKey, targetDoc)
          : undefined
    if (
      typeof leftVal !== 'number' ||
      !Number.isFinite(leftVal) ||
      typeof rightVal !== 'number' ||
      !Number.isFinite(rightVal)
    ) {
      continue
    }
    const rowVal = evaluateRelationArithmetic(leftVal, rightVal, props.operator)
    if (rowVal !== null && Number.isFinite(rowVal)) {
      rowValues.push(rowVal)
    }
  }

  return applyRelationAggregate(rowValues, props.aggregate)
}

/** Finds references of the requested type in the selected space or the execution card's current space. */
export async function FindObjects (
  value: unknown,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<Ref<Doc>[]> {
  if (typeof props._class !== 'string') {
    throw processError(process.error.RequiredParamsNotProvided, { params: '_class' })
  }
  const definition = control.client.getModel().findObject(execution.process)
  if (definition === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const targetClass = resolveAttributeId(definition, props._class as Ref<Class<Doc>>)
  const hierarchy = control.client.getHierarchy()
  const targetCard =
    control.cache.get(execution.card) ?? (await control.client.findOne(cardPlugin.class.Card, { _id: execution.card }))
  if (targetCard === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.card })
  control.cache.set(execution.card, targetCard)

  const rawQuery = props.query ?? {}
  if (typeof rawQuery !== 'object' || Array.isArray(rawQuery) || '$or' in rawQuery) {
    throw processError(process.error.RequiredParamsNotProvided, { params: 'query' })
  }
  const query: DocumentQuery<Doc> = {}
  for (const [key, rawValue] of Object.entries(rawQuery)) {
    // The search scope is configured separately from the criteria.
    if (key === 'space') continue
    const field = checkMixinKey(resolveAttributeId(definition, key), targetClass, hierarchy)
    query[field] = await resolveFindValue(rawValue, control, execution)
  }
  query.space = targetCard.space
  if (props.selectionSpace != null) {
    const selected: unknown =
      typeof props.selectionSpace === 'string'
        ? await getContextValue(props.selectionSpace, control, execution)
        : undefined
    const space = typeof selected === 'object' && selected !== null && '_id' in selected ? selected._id : selected
    if (typeof space !== 'string' || space.trim() === '') {
      throw processError(process.error.RequiredParamsNotProvided, { params: 'selectionSpace' })
    }
    query.space = space as Ref<Space>
  }

  let sort: SortingQuery<Doc> | undefined
  if (props.$sort != null) {
    sort = Object.fromEntries(
      Object.entries(props.$sort).map(([key, order]) => [
        checkMixinKey(resolveAttributeId(definition, key), targetClass, hierarchy),
        order
      ])
    ) as SortingQuery<Doc>
  }
  const docs = await control.client.findAll(targetClass, query, { sort })
  return docs.map((doc) => doc._id)
}

async function resolveFindValue (
  value: unknown,
  control: ProcessControl,
  execution: Execution,
  pattern: boolean = false
): Promise<unknown> {
  if (Array.isArray(value)) {
    return await Promise.all(value.map(async (item: unknown) => await resolveFindValue(item, control, execution)))
  }
  if (value !== null && typeof value === 'object') {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, item]) => [
        key,
        await resolveFindValue(item, control, execution, key === '$like')
      ])
    )
    return Object.fromEntries(entries)
  }
  if (pattern && typeof value === 'string') {
    // The criteria editor wraps a "contains" context in SQL wildcard characters.
    const prefix = value.startsWith('%') ? '%' : ''
    const suffix = value.endsWith('%') ? '%' : ''
    const source = value.slice(prefix.length, value.length - suffix.length)
    if ((prefix !== '' || suffix !== '') && parseContext(source) !== undefined) {
      return prefix + String(await getContextValue(source, control, execution)) + suffix
    }
  }
  return value == null ? value : await getContextValue(value, control, execution)
}

// #region ArrayReduce

export async function FirstValue (
  value: any[],
  props: Record<string, any>,
  control: ProcessControl
): Promise<any | undefined> {
  if (!Array.isArray(value)) return value
  const { _class, $sort } = props
  if ($sort == null || value.length === 0) return value[0]

  if (typeof value[0] === 'string') {
    if (_class == null) return value[0]
    const docs = await control.client.findAll(_class, { _id: { $in: value } }, { sort: $sort, limit: 1 })
    return docs[0]?._id
  }

  if (typeof value[0] === 'object' && value[0] !== null) {
    const docs = [...value]
    sortDocs(docs, $sort, _class ?? docs[0]._class ?? core.class.Doc, control)
    return docs[0]
  }

  return value[0]
}

export function LastValue (value: Doc[]): Doc | undefined {
  if (!Array.isArray(value)) return value
  if (value.length === 0) return
  return value[value.length - 1]
}

export function Random (value: Doc[]): Doc {
  if (!Array.isArray(value)) return value
  return value[Math.floor(Math.random() * value.length)]
}

export function All (value: Doc[]): Doc[] {
  return value ?? []
}

export async function FirstMatchValue (
  value: any[],
  props: Record<string, any>,
  control: ProcessControl
): Promise<any | undefined> {
  if (value == null) {
    return
  }
  if (!Array.isArray(value)) return value
  const { _class, $sort, ...otherProps } = props
  if (value.length === 0) return
  if (typeof value[0] === 'string') {
    if (_class == null) return
    const docs = await control.client.findAll(_class, { _id: { $in: value } })
    const matched = matchQuery(docs, otherProps, core.class.Doc, control.client.getHierarchy(), true)
    if ($sort != null) sortDocs(matched, $sort, _class, control)
    return matched[0]?._id
  } else if (typeof value[0] === 'object') {
    const matched = matchQuery(value, otherProps, core.class.Doc, control.client.getHierarchy(), true)
    if ($sort != null) sortDocs(matched, $sort, _class ?? matched[0]?._class ?? core.class.Doc, control)
    return matched[0]
  }
}

function sortDocs (docs: Doc[], sort: SortingQuery<Doc>, _class: Ref<Class<Doc>>, control: ProcessControl): void {
  resultSort(docs, sort, _class, control.client.getHierarchy(), control.client.getModel())
}

export async function AllMatchValue (
  value: any[],
  props: Record<string, any>,
  control: ProcessControl
): Promise<any[] | undefined> {
  if (value == null) {
    return
  }
  if (!Array.isArray(value)) return value
  const { _class, ...otherProps } = props
  if (_class == null) return
  if (value.length === 0) return
  if (typeof value[0] === 'string') {
    const docs = await control.client.findAll(_class, { _id: { $in: value } })
    return matchQuery(docs, otherProps, core.class.Doc, control.client.getHierarchy(), true).map((p) => p._id)
  } else if (typeof value[0] === 'object') {
    return matchQuery(value, otherProps, core.class.Doc, control.client.getHierarchy(), true)
  }
}

// #endregion

// #region Array

export async function Insert (
  value: any[],
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<any[]> {
  if (value == null) {
    value = []
  }
  if (!Array.isArray(value)) return value
  if (props.value == null) return value
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    Array.isArray(val) ? value.push(...val) : value.push(val)
  } else {
    value.push(props.value)
  }
  return value
}

export async function Remove (
  value: any[],
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<any[]> {
  if (value == null) {
    value = []
  }
  if (!Array.isArray(value)) return value
  if (props.value == null) return value
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    return value.filter((item) => item !== val)
  } else {
    return value.filter((item) => item !== props.value)
  }
}

export function RemoveFirst (value: any[]): any[] {
  if (value == null) {
    value = []
  }
  if (!Array.isArray(value)) return value
  return value.slice(1)
}

export function RemoveLast (value: any[]): any[] {
  if (value == null) {
    value = []
  }
  if (!Array.isArray(value)) return value
  return value.slice(0, -1)
}

export async function Filter (value: any[], props: Record<string, any>, control: ProcessControl): Promise<any[]> {
  if (value == null) {
    return []
  }
  if (!Array.isArray(value)) return value
  const { _class, ...otherProps } = props
  if (_class == null) return value
  if (value.length === 0) return value
  if (typeof value[0] === 'string') {
    const docs = await control.client.findAll(_class, { _id: { $in: value } })
    return matchQuery(docs, otherProps, core.class.Doc, control.client.getHierarchy(), true).map((p) => p._id)
  } else if (typeof value[0] === 'object') {
    return matchQuery(value, otherProps, core.class.Doc, control.client.getHierarchy(), true)
  }
  return value
}

// #endregion

// #region String

export function UpperCase (value: string): string {
  if (typeof value !== 'string') return value
  return value.toUpperCase()
}

export function LowerCase (value: string): string {
  if (typeof value !== 'string') return value
  return value.toLowerCase()
}

export function Trim (value: string): string {
  if (typeof value !== 'string') return value
  return value.trim()
}

export async function Prepend (
  value: string,
  props: Record<string, string>,
  control: ProcessControl,
  execution: Execution
): Promise<string> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'string') return value
    return val + value
  } else if (typeof value === 'string') {
    return props.value + value
  }
  return value
}

export async function Append (
  value: string,
  props: Record<string, string>,
  control: ProcessControl,
  execution: Execution
): Promise<string> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'string') return value
    return value + val
  } else if (typeof value === 'string') {
    return value + props.value
  }
  return value
}

async function resolveMarkupValue (
  value: unknown,
  control: ProcessControl,
  execution: Execution
): Promise<string | undefined> {
  if (typeof value !== 'string') return
  const context = parseContext(value)
  if (context === undefined) return value
  const resolved = await getContextValue(value, control, execution)
  return typeof resolved === 'string' ? resolved : undefined
}

function joinMarkup (...values: Array<string | undefined>): string {
  const content = values
    .filter((value): value is string => value !== undefined && !isEmptyMarkup(value))
    .flatMap((value) => markupToJSON(value).content ?? [])
  return jsonToMarkup(nodeDoc(...content))
}

export async function PrependMarkup (
  value: string,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<string> {
  const prefix = await resolveMarkupValue(props.value, control, execution)
  return joinMarkup(prefix, value)
}

export async function AppendMarkup (
  value: string,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<string> {
  const suffix = await resolveMarkupValue(props.value, control, execution)
  return joinMarkup(value, suffix)
}

export function Replace (value: string, props: Record<string, string>): string {
  if (typeof value !== 'string') return value
  return value.replace(props.search, props.replacement)
}

export function ReplaceAll (value: string, props: Record<string, string>): string {
  if (typeof value !== 'string') return value
  return value.replaceAll(props.search, props.replacement)
}

export function Split (value: string, props: Record<string, string>): string {
  if (typeof value !== 'string') return value
  return value.split(props.separator)[0]
}

export function Cut (value: string, props: Record<string, number>): string {
  if (typeof value !== 'string') return value
  const start = props.start ?? 1
  const end = props.end ?? value.length + 1
  return value.slice(start - 1, end)
}

// #endregion

// #region Dates

export function FirstWorkingDayAfter (val: Timestamp): Timestamp {
  if (typeof val !== 'number') return val
  const value = new Date(val)
  const day = value.getUTCDay()
  if (day === 6 || day === 0) {
    const date = value.getDate() + (day === 6 ? 2 : 1)
    const res = value.setDate(date)
    return res
  }
  return val
}

/** Shifts a date by a literal or context-provided number of calendar units. */
export async function Offset (
  val: Timestamp,
  props: Record<string, unknown>,
  control: ProcessControl,
  execution: Execution
): Promise<Timestamp> {
  if (typeof val !== 'number') return val
  const value = new Date(val)
  const resolvedOffset = await getContextValue(props.offset, control, execution)
  if (typeof resolvedOffset !== 'number' || !Number.isFinite(resolvedOffset)) return val
  const offset = resolvedOffset * (props.direction === 'after' ? 1 : -1)
  switch (props.offsetType) {
    case 'days':
      return value.setDate(value.getDate() + offset)
    case 'weeks':
      return value.setDate(value.getDate() + 7 * offset)
    case 'months':
      return value.setMonth(value.getMonth() + offset)
  }
  return val
}

export async function DateDifference (
  value: Timestamp,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  if (typeof value !== 'number') return 0
  const otherDate = await getContextValue(props.otherDate, control, execution)
  if (typeof otherDate !== 'number') return 0

  const diff = value - otherDate
  const v = new Date(value)
  const o = new Date(otherDate)
  switch (props.unit) {
    case 'hours':
      return Math.floor(diff / (1000 * 60 * 60))
    case 'weeks':
      return Math.floor(diff / (1000 * 60 * 60 * 24 * 7))
    case 'months':
      return (v.getUTCFullYear() - o.getUTCFullYear()) * 12 + (v.getUTCMonth() - o.getUTCMonth())
    case 'years':
      return v.getUTCFullYear() - o.getUTCFullYear()
    case 'days':
    default:
      return Math.floor(diff / (1000 * 60 * 60 * 24))
  }
}

// #endregion

// #region Numbers

export async function Add (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return value + val
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return value + props.value
  }
  return value
}

export async function Subtract (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return value - val
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return value - props.value
  }
  return value
}

export async function Multiply (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return value * val
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return value * props.value
  }
  return value
}

export async function Divide (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (val === 0 || typeof val !== 'number') {
      return value // Avoid division by zero
    }
    return value / val
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    if (props.value === 0) {
      return value // Avoid division by zero
    }
    return value / props.value
  }
  return value
}

export async function Modulo (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (val === 0 || typeof val !== 'number') {
      return value // Avoid division by zero
    }
    return value % val
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    if (props.value === 0) {
      return value // Avoid division by zero
    }
    return value % props.value
  }
  return value
}

export async function Power (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return Math.pow(value, val)
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return Math.pow(value, props.value)
  }
  return value
}

export function Sqrt (value: number): number {
  if (typeof value === 'number') {
    return Math.sqrt(value)
  }
  return value
}

export function Round (value: number): number {
  if (typeof value === 'number') {
    return Math.round(value)
  }
  return value
}

export function Absolute (value: number): number {
  if (typeof value === 'number') {
    return Math.abs(value)
  }
  return value
}

export function Ceil (value: number): number {
  if (typeof value === 'number') {
    return Math.ceil(value)
  }
  return value
}

export function Floor (value: number): number {
  if (typeof value === 'number') {
    return Math.floor(value)
  }
  return value
}

export async function Min (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return Math.min(value, val)
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return Math.min(value, props.value)
  }
  return value
}

export async function Max (
  value: number,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<number> {
  const context = parseContext(props.value)
  if (context !== undefined) {
    const val = await getContextValue(props.value, control, execution)
    if (typeof val !== 'number') return value
    return Math.max(value, val)
  } else if (typeof value === 'number' && typeof props.value === 'number') {
    return Math.max(value, props.value)
  }
  return value
}

// #endregion

// #region Func

export async function RoleContext (
  value: null,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<Ref<Employee>[]> {
  const targetRole = props.target
  if (targetRole === undefined) return []
  const targetCard =
    control.cache.get(execution.card) ?? (await control.client.findOne(cardPlugin.class.Card, { _id: execution.card }))
  if (targetCard === undefined) return []
  const targetSpace =
    control.cache.get(targetCard.space) ?? (await control.client.findOne(core.class.Space, { _id: targetCard.space }))
  if (targetSpace === undefined) return []
  const mixin = control.client.getHierarchy().as(targetSpace, core.mixin.SpacesTypeData)
  const accs = (mixin as any)[targetRole]
  if (accs === undefined || accs.length === 0) return []
  const users = await control.client.findAll(contact.mixin.Employee, { personUuid: { $in: accs } })
  return users.map((it) => it._id)
}

export async function TableFromRelation (
  value: null,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<string> {
  return await buildMarkdownTableForRelation(control, execution, props)
}

export async function CurrentUser (
  value: null,
  props: Record<string, any>,
  control: ProcessControl
): Promise<Ref<Person> | undefined> {
  const socialId = await control.client.findOne(contact.class.SocialIdentity, { _id: control.client.user as any })
  return socialId?.attachedTo
}

export async function CurrentDate (): Promise<Timestamp> {
  return Date.now()
}

export function EmptyValue (): null {
  return null
}

export function EmptyArray (): any[] {
  return []
}

export async function ExecutionInitiator (
  value: null,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<Ref<Person> | undefined> {
  const socialId = await control.client.findOne(contact.class.SocialIdentity, {
    _id: (execution.createdBy ?? execution.modifiedBy) as any
  })
  return socialId?.attachedTo
}

export async function ExecutionStarted (
  value: null,
  props: Record<string, any>,
  control: ProcessControl,
  execution: Execution
): Promise<Timestamp> {
  return execution.createdOn ?? execution.modifiedOn
}

// #endregion

// #region Convert

export function StringFromNumber (value: number): string {
  if (value == null) return ''
  return String(value)
}

export function StringFromDate (value: Timestamp): string {
  if (value == null) return ''
  return new Date(value).toISOString()
}

export function StringFromBoolean (value: boolean): string {
  if (value == null) return ''
  return String(value)
}

export function NumberFromDate (value: Timestamp): number {
  return value
}

/** Interprets milliseconds since the Unix epoch as a process date. */
export function DateFromNumber (value: number): Timestamp {
  return value
}

export function NumberFromString (value: string): number {
  return Number(value)
}

export function DateFromString (value: string): Date {
  return new Date(value)
}

export function YearFromDate (value: Date): number {
  return new Date(value).getFullYear()
}

export function MonthFromDate (value: Date): number {
  return new Date(value).getMonth() + 1
}

export function DayFromDate (value: Date): number {
  return new Date(value).getDate()
}

export function StringFromMarkup (value: string): string {
  return markupToText(value)
}

export function MarkupFromString (value: string): string {
  return value
}

export function StringFromIdentifier (value: string): string {
  return value
}

export function StringFromEnum (value: string): string {
  if (value == null) return ''
  return String(value)
}

export function EnumFromString (value: string): string {
  return value
}

// #endregion
