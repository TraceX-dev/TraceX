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
import core, { type Association, type Doc, type Ref, type RefTo } from '@hcengineering/core'
import process, {
  type ContextId,
  type Execution,
  type ExecutionContext,
  parseContext,
  type Process,
  type SelectedUserRequest,
  type Step,
  type Transition
} from '@hcengineering/process'
import { resolveSelectionQuery, resolveSelectionSpace } from './selection-space'
import { type InputCollector } from './input-collector'
import type { PlannedField, ProcessInputDescriptor, ProcessPlannerContext, TransitionPlanResult } from './input-types'
import {
  getActionUserRequestInputs,
  getVirtualRequestContext,
  sortAttributes,
  translateLabel,
  typeDescriptor,
  wrapArrayType
} from './input-utils'
import { validateFieldValue } from './input-validation'

export async function buildRequestFields (
  ctx: ProcessPlannerContext,
  definition: Process,
  action: Step<Doc>,
  cardDoc: Doc | undefined,
  execution: Execution,
  userContext: ExecutionContext,
  virtualContext: SelectedUserRequest | undefined,
  virtualKey: string,
  normalInputs: SelectedUserRequest[]
): Promise<
  Array<
    Omit<PlannedField, 'key' | 'descriptor'> & {
      candidate?: string
      fallback: string
      base: Omit<ProcessInputDescriptor, 'key'>
    }
  >
> {
  const hierarchy = ctx.hierarchy
  const fields: Array<
    Omit<PlannedField, 'key' | 'descriptor'> & {
      candidate?: string
      fallback: string
      base: Omit<ProcessInputDescriptor, 'key'>
    }
  > = []

  if (virtualContext?.type === 'userRequest') {
    const classId = virtualContext._class
    const allAttributes =
      virtualKey === 'requiredFields'
        ? Array.from(hierarchy.getAllAttributes(classId, core.class.Doc).values())
        : Array.from(hierarchy.getOwnAttributes(classId).values())
    for (const attr of sortAttributes(allAttributes)) {
      if (virtualKey === 'requiredFields' && attr.name === 'title') continue
      if (attr.hidden === true) continue
      const isConfigured =
        virtualKey === 'requiredFields'
          ? action.params[attr.name] !== undefined
          : action.params.props !== undefined &&
            typeof action.params.props === 'object' &&
            action.params.props !== null &&
            (action.params.props as Record<string, unknown>)[attr.name] !== undefined
      if (attr.required !== true || isConfigured) continue
      const name = await translateLabel(attr.label, attr.name)
      fields.push({
        kind: 'virtual',
        internalId: `virtual:${virtualContext.id}:${attr.name}`,
        candidate: attr.name,
        fallback: attr.name,
        base: {
          name,
          type: await typeDescriptor(ctx, attr.type),
          required: true
        },
        rule: { type: attr.type, required: true, attribute: attr },
        virtual: { contextId: virtualContext.id, attrName: attr.name }
      })
    }
  }

  for (const input of normalInputs) {
    const target = parseContext(action.params._id)
    const relation =
      action.methodId === process.method.AddRelation && target?.type === 'userRequest' && target.id === input.id
        ? {
            association: action.params.association as Ref<Association>,
            direction: action.params.direction as 'A' | 'B',
            versions:
              action.params.versions === 'latest' || action.params.versions === 'effective'
                ? (action.params.versions as 'latest' | 'effective')
                : ('all' as const)
          }
        : undefined
    const selectionSpace = await resolveSelectionSpace(
      ctx.client,
      definition,
      cardDoc,
      userContext,
      input.selectionSpace
    )
    const docQuery = await resolveSelectionQuery(
      ctx.client,
      execution.card,
      selectionSpace,
      relation,
      input.key === '' || input.key === '_id' ? input._class : undefined,
      input.versions
    )
    const candidate = input.key !== '' && input.key !== '_id' ? input.key : undefined
    const fallback = input.id

    if (input.key === '_class') {
      const attr = hierarchy.findAttribute(input._class, input.key)
      const name = attr !== undefined ? await translateLabel(attr.label, '_class') : '_class'
      fields.push({
        kind: 'request',
        internalId: input.id,
        candidate,
        fallback,
        base: {
          name,
          type: attr !== undefined ? await typeDescriptor(ctx, attr.type) : { kind: 'class' },
          required: true,
          classParent: input._class,
          ...(selectionSpace !== undefined ? { selectionSpace } : {})
        },
        rule: {
          type: attr?.type,
          required: true,
          attribute: attr,
          special: 'class',
          classParent: input._class,
          docQuery
        }
      })
      continue
    }

    if (input.key === '' || input.key === '_id') {
      const refType: RefTo<Doc> = {
        _class: core.class.RefTo,
        label: core.string.Ref,
        to: input._class
      }
      const effectiveType = input.multiple === true ? wrapArrayType(refType) : refType
      const name = await translateLabel(core.string.Object, '_id')
      fields.push({
        kind: 'request',
        internalId: input.id,
        fallback,
        base: {
          name,
          type: await typeDescriptor(ctx, effectiveType),
          required: true,
          ...(input.multiple === true ? { multiple: true } : {}),
          ...(selectionSpace !== undefined ? { selectionSpace } : {})
        },
        rule: { type: effectiveType, required: true, docQuery }
      })
      continue
    }

    const attr = hierarchy.findAttribute(input._class, input.key)
    if (attr === undefined) {
      fields.push({
        kind: 'request',
        internalId: input.id,
        candidate,
        fallback,
        base: {
          name: input.key,
          type: { kind: 'unknown' },
          required: true,
          ...(input.multiple === true ? { multiple: true } : {}),
          ...(selectionSpace !== undefined ? { selectionSpace } : {})
        },
        rule: { required: true, docQuery }
      })
      continue
    }
    const effectiveType = input.multiple === true ? wrapArrayType(attr.type) : attr.type
    fields.push({
      kind: 'request',
      internalId: input.id,
      candidate,
      fallback,
      base: {
        name: await translateLabel(attr.label, input.key),
        type: await typeDescriptor(ctx, effectiveType),
        required: true,
        ...(input.multiple === true ? { multiple: true } : {}),
        ...(selectionSpace !== undefined ? { selectionSpace } : {})
      },
      rule: { type: effectiveType, required: true, attribute: attr, docQuery }
    })
  }
  return fields
}

export async function planTransitionUserInputs (
  ctx: ProcessPlannerContext,
  processId: Ref<Process>,
  transition: Transition,
  userContext: ExecutionContext,
  skipExisting: boolean,
  execution: Execution,
  collector: InputCollector
): Promise<TransitionPlanResult> {
  const definition = ctx.model.findObject<Process>(processId)
  if (definition === undefined) {
    throw new Error(`Process ${processId} was not found`)
  }
  let changed = false
  const current: ExecutionContext = userContext

  for (const action of transition.actions) {
    if (action == null) continue
    const { virtualContext, virtualKey } = getVirtualRequestContext(action)
    const inputs = getActionUserRequestInputs(action, (context) => skipExisting && current[context.id] !== undefined)

    const needsCard = inputs.some((input) => parseContext(input.selectionSpace)?.type === 'attribute')
    const cardDoc =
      needsCard && execution.card !== undefined
        ? await ctx.client.findOne(card.class.Card, { _id: execution.card })
        : undefined
    const fieldsMeta = await buildRequestFields(
      ctx,
      definition,
      action,
      cardDoc,
      execution,
      current,
      virtualContext,
      virtualKey,
      inputs
    )

    if (fieldsMeta.length === 0) continue

    const actionFields: PlannedField[] = []
    for (const meta of fieldsMeta) {
      const key = collector.assignKey(meta.candidate, meta.fallback)
      const { candidate, fallback, base, ...field } = meta
      void candidate
      void fallback
      actionFields.push(collector.addField(key, base, field))
    }

    for (const field of actionFields) {
      const hasProvided = Object.hasOwn(collector.supplied, field.key)
      if (!hasProvided) {
        collector.missing.push(field.key)
        continue
      }
      const value = collector.supplied[field.key]
      if (value === undefined || value === null) {
        collector.invalid.push({
          key: field.key,
          reason: 'required_value_missing',
          message: 'Required value must not be empty.'
        })
        continue
      }
      const invalid = await validateFieldValue(ctx, field, value)
      if (invalid !== undefined) collector.invalid.push({ ...invalid, key: field.key })
    }
    if (collector.missing.length > 0 || collector.invalid.length > 0) {
      return collector.failure()
    }

    const grouped: Record<string, Record<string, unknown>> = {}
    for (const field of actionFields) {
      const value = collector.supplied[field.key]
      if (field.kind === 'virtual' && field.virtual !== undefined) {
        const target = grouped[field.virtual.contextId] ?? {}
        target[field.virtual.attrName] = value
        grouped[field.virtual.contextId] = target
      } else {
        current[field.internalId as ContextId] = value
      }
    }
    for (const [virtualId, obj] of Object.entries(grouped)) {
      current[virtualId as ContextId] = obj
    }
    changed = true
  }

  return { ok: true, context: current, changed }
}
