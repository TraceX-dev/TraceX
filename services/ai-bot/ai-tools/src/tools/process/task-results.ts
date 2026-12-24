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

import card from '@hcengineering/card'
import { type Doc, getObjectValue, toRank } from '@hcengineering/core'
import type { ContextId, Execution, ExecutionContext, Process, ProcessToDo } from '@hcengineering/process'
import { resolveSelectionQuery, resolveSelectionSpace, type ResolvedUserResult } from './selection-space'
import { getAttrEditor, getVisibleResults, isRequiredValueFilled } from './visibility'
import { InputCollector } from './input-collector'
import type { PlannedField, ProcessInputDescriptor, ProcessPlannerContext } from './input-types'
import { translateLabel, typeDescriptor } from './input-utils'
import { validateFieldValue } from './input-validation'

interface ResolvedResultEntry {
  result: ResolvedUserResult
  key: string
  prefill: unknown
}

export async function resolveTaskResults (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo
): Promise<{ results: ResolvedResultEntry[], targetDoc: Doc } | undefined> {
  const inputResults = todo.completionMode === 'all' ? [] : (todo.results ?? [])
  if (inputResults.length === 0) return undefined
  const doc = await ctx.client.findOne(card.class.Card, { _id: execution.card })
  if (doc === undefined) return undefined
  const definition = ctx.model.findObject<Process>(execution.process)
  if (definition === undefined) return undefined
  const hierarchy = ctx.hierarchy
  const isMixin = hierarchy.isMixin(definition.masterTag)
  const targetDoc = (isMixin ? hierarchy.as(doc, definition.masterTag) : doc) as Doc
  const targetClass = isMixin ? definition.masterTag : doc._class

  const filtered = inputResults
    .filter((result) => result.required === undefined || getAttrEditor(result.type, hierarchy) !== undefined)
    .map((result) => {
      const attr = result.key !== undefined ? hierarchy.findAttribute(targetClass, result.key) : undefined
      const rank = attr === undefined ? undefined : (attr.rank ?? toRank(attr._id) ?? '')
      return { result, attr, rank }
    })
  filtered.sort((a, b) => {
    if (a.rank === undefined) return b.rank === undefined ? 0 : 1
    if (b.rank === undefined) return -1
    return a.rank.localeCompare(b.rank)
  })
  if (filtered.length === 0) return undefined
  const results = await Promise.all(
    filtered.map(async ({ result, attr }): Promise<ResolvedResultEntry> => {
      const selectionSpace = await resolveSelectionSpace(
        ctx.client,
        definition,
        targetDoc,
        execution.context,
        result.selectionSpace
      )
      const docQuery = await resolveSelectionQuery(ctx.client, execution.card, selectionSpace, result.excludeRelation)
      return {
        result: {
          ...result,
          name: attr?.label !== undefined ? await translateLabel(attr.label, result.name) : result.name,
          attribute: attr,
          selectionSpace,
          docQuery
        },
        key: '',
        prefill: undefined
      }
    })
  )
  return { results, targetDoc }
}

interface ResultStageResult {
  ok: boolean
  active: boolean
  context?: ExecutionContext
}

export async function runResultStage (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo,
  collector: InputCollector,
  collectOnly: boolean
): Promise<ResultStageResult> {
  const resolved = await resolveTaskResults(ctx, execution, todo)
  if (resolved === undefined) return { ok: true, active: false }
  const { results, targetDoc } = resolved
  const inputResults = todo.completionMode === 'all' ? [] : (todo.results ?? [])
  const definition = ctx.model.findObject<Process>(execution.process)
  if (definition === undefined) return { ok: true, active: false }
  const hierarchy = ctx.hierarchy

  for (const entry of results) {
    const candidate = entry.result.key !== undefined && entry.result.key.trim() !== '' ? entry.result.key : undefined
    entry.key = collector.assignKey(candidate, entry.result._id)
    entry.prefill =
      entry.result.key !== undefined
        ? (getObjectValue(entry.result.key, targetDoc) ?? execution.context[entry.result._id])
        : execution.context[entry.result._id]
  }

  const values: Record<ContextId, unknown> = {}
  for (const entry of results) {
    const supplied = Object.hasOwn(collector.supplied, entry.key) ? collector.supplied[entry.key] : undefined
    values[entry.result._id] = Object.hasOwn(collector.supplied, entry.key) ? supplied : entry.prefill
  }
  const visible = getVisibleResults(
    results.map((entry) => entry.result),
    values,
    hierarchy,
    targetDoc
  )
  const visibleIds = new Set(visible.map((result) => result._id))
  const resultFields = new Map<ContextId, PlannedField>()

  for (const entry of results) {
    if (!visibleIds.has(entry.result._id)) continue
    const hasProvided = Object.hasOwn(collector.supplied, entry.key)
    const effective = hasProvided ? collector.supplied[entry.key] : entry.prefill
    const required = entry.result.required !== false
    const planned = collector.addField(
      entry.key,
      {
        name: entry.result.name,
        type: await typeDescriptor(ctx, entry.result.type),
        required,
        ...(entry.result.selectionSpace !== undefined ? { selectionSpace: entry.result.selectionSpace } : {}),
        ...(effective !== undefined ? { value: effective } : {}),
        ...(!hasProvided && effective !== undefined ? { prefilled: true } : {})
      },
      {
        kind: 'result',
        internalId: entry.result._id,
        rule: {
          type: entry.result.type,
          required,
          attribute: entry.result.attribute,
          docQuery: entry.result.docQuery
        },
        result: entry.result
      }
    )
    resultFields.set(entry.result._id, planned)
  }

  if (collectOnly) return { ok: true, active: true }

  const valuesToApply = new Map<ContextId, unknown>()
  for (const entry of results) {
    if (!visibleIds.has(entry.result._id)) continue
    const field = resultFields.get(entry.result._id)
    if (field === undefined) continue
    const hasProvided = Object.hasOwn(collector.supplied, field.key)
    if (hasProvided) {
      const value = collector.supplied[field.key]
      if (value === undefined || (value === null && !field.rule.required)) continue
      if (value === null || (field.rule.required && !isRequiredValueFilled(value, field.rule.type))) {
        collector.invalid.push({
          key: field.key,
          reason: 'required_value_missing',
          message: 'Required value must not be empty.'
        })
        continue
      }
      const invalid = await validateFieldValue(ctx, field, value)
      if (invalid !== undefined) {
        collector.invalid.push(invalid)
        continue
      }
      valuesToApply.set(entry.result._id, value)
      continue
    }
    const prefill = entry.prefill
    if (prefill === undefined || prefill === null) {
      if (field.rule.required) collector.missing.push(field.key)
      continue
    }
    if (field.rule.required && !isRequiredValueFilled(prefill, field.rule.type)) {
      collector.missing.push(field.key)
      continue
    }
    const invalid = await validateFieldValue(ctx, field, prefill)
    if (invalid !== undefined) {
      if (field.rule.required) collector.missing.push(field.key)
      continue
    }
    valuesToApply.set(entry.result._id, prefill)
  }

  if (collector.missing.length > 0 || collector.invalid.length > 0) return { ok: false, active: true }

  const next: ExecutionContext = { ...execution.context }
  for (const result of inputResults) Reflect.deleteProperty(next, result._id)
  for (const entry of results) {
    if (!visibleIds.has(entry.result._id)) continue
    if (valuesToApply.has(entry.result._id)) next[entry.result._id] = valuesToApply.get(entry.result._id)
  }
  return { ok: true, active: true, context: next }
}

export async function getTaskInitialInputs (
  ctx: ProcessPlannerContext,
  execution: Execution,
  todo: ProcessToDo
): Promise<ProcessInputDescriptor[]> {
  const collector = new InputCollector({})
  const stage = await runResultStage(ctx, execution, todo, collector, true)
  return stage.active ? [...collector.fields] : []
}
