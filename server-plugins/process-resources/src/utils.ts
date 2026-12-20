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
  ArrOf,
  checkMixinKey,
  type Class,
  Doc,
  getObjectValue,
  type ModelDb,
  type Ref,
  RefTo
} from '@hcengineering/core'
import { getEmbeddedLabel, getResource } from '@hcengineering/platform'
import process, {
  Execution,
  parseContext,
  Process,
  ProcessError,
  processError,
  SelectedConst,
  SelectedContext,
  SelectedContextFunc,
  SelectedExecutionContext,
  SelectedNested,
  SelectedRelation,
  SelectedUserRequest
} from '@hcengineering/process'
import serverProcess, { ProcessControl, reportProcessDiagnostic } from '@hcengineering/server-process'

export async function getContextValue (value: any, control: ProcessControl, execution: Execution): Promise<any> {
  const context = parseContext(value)
  if (context !== undefined) {
    let value: any | undefined
    try {
      if (context.type === 'attribute') {
        value = getAttributeValue(control, execution, context)
      } else if (context.type === 'relation') {
        value = await getRelationValue(control, execution, context)
      } else if (context.type === 'nested') {
        value = await getNestedValue(control, execution, context)
      } else if (context.type === 'userRequest') {
        value = getUserRequestValue(control, execution, context)
      } else if (context.type === 'function') {
        value = await getFunctionValue(control, execution, context)
      } else if (context.type === 'context') {
        value = await getExecutionContextValue(control, execution, context)
      } else if (context.type === 'const') {
        value = getConstValue(control, execution, context)
      }
      return await fillValue(value, context, control, execution)
    } catch (err: any) {
      if (err instanceof ProcessError && context.fallbackValue !== undefined) {
        return await fillValue(context.fallbackValue, context, control, execution)
      }
      if (
        err instanceof ProcessError &&
        [
          process.error.EmptyAttributeContextValue,
          process.error.EmptyRelatedObjectValue,
          process.error.RelatedObjectNotFound,
          process.error.ContextValueNotProvided,
          process.error.UserRequestedValueNotProvided,
          process.error.EmptyFunctionResult
        ].includes(err.message)
      ) {
        reportProcessDiagnostic(control, {
          code: 'missing-value',
          message: process.string.DiagnosticMissingValue,
          fields: context.type === 'attribute' ? [context.key] : undefined
        })
      }
      throw err
    }
  } else if (typeof value === 'object' && !Array.isArray(value)) {
    for (const key in value) {
      value[key] = await getContextValue(value[key], control, execution)
    }
    return value
  } else {
    return value
  }
}

export function resolveAttributeId<T extends string> (_process: Process, key: T): T {
  if (_process.bindings?.[key] !== undefined) {
    return _process.bindings[key] as T
  }
  return key
}

function getValue (control: ProcessControl, execution: Execution, rawKey: string, card: Doc): any {
  const hierarchy = control.client.getHierarchy()
  const _process = control.client.getModel().findObject(execution.process)
  if (_process === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const realKey = resolveAttributeId(_process, rawKey)
  const key = checkMixinKey(realKey, _process.masterTag, hierarchy)
  return getObjectValue(key, card)
}

function getConstValue (control: ProcessControl, execution: Execution, context: SelectedConst): any {
  return context.value
}

function getAttributeValue (control: ProcessControl, execution: Execution, context: SelectedContext): any {
  const card = control.cache.get(execution.card)
  if (card !== undefined) {
    const val = getValue(control, execution, context.key, card)
    if (val == null) {
      const definition = control.client.getModel().findObject(execution.process)
      const key = definition !== undefined ? resolveAttributeId(definition, context.key) : context.key
      const attr = control.client.getHierarchy().findAttribute(card._class, key)
      if (attr !== undefined && (context.functions?.length ?? 0) > 0) {
        return val
      }
      throw processError(
        process.error.EmptyAttributeContextValue,
        {},
        { attr: attr?.label ?? getEmbeddedLabel(context.key) }
      )
    }
    return val
  } else {
    throw processError(process.error.ObjectNotFound, { _id: execution.card }, {}, true)
  }
}

async function fillValue (
  value: any,
  context: SelectedContext,
  control: ProcessControl,
  execution: Execution
): Promise<any> {
  for (const func of context.functions ?? []) {
    const transform = control.client.getModel().findObject(func.func)
    if (transform === undefined) throw processError(process.error.MethodNotFound, { methodId: func.func }, {}, true)
    if (!control.client.getHierarchy().hasMixin(transform, serverProcess.mixin.FuncImpl)) {
      throw processError(process.error.MethodNotFound, { methodId: func.func }, {}, true)
    }
    const funcImpl = control.client.getHierarchy().as(transform, serverProcess.mixin.FuncImpl)
    const f = await getResource(funcImpl.func)
    value = await f(value, func.props, control, execution)
  }
  return value
}

function hasArrayAggregate (context: SelectedContext, model: ModelDb): boolean {
  return context.functions?.some(({ func }) => model.findObject(func)?.arrayElement !== undefined) === true
}

async function getNestedValue (control: ProcessControl, execution: Execution, context: SelectedNested): Promise<any> {
  const card = control.cache.get(execution.card)
  if (card === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.card }, {}, true)
  const model = control.client.getModel()
  const hierarchy = control.client.getHierarchy()
  const _process = model.findObject(execution.process)
  if (_process === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const realPath = resolveAttributeId(_process, context.path)
  const attr = hierarchy.findAttribute(card._class, realPath)
  if (attr === undefined) throw processError(process.error.AttributeNotExists, { key: realPath })
  const nestedValue = getValue(control, execution, context.path, card)
  if (
    attr.type._class === core.class.ArrOf &&
    context.sourceFunction === undefined &&
    (nestedValue == null || (Array.isArray(nestedValue) && nestedValue.length === 0)) &&
    hasArrayAggregate(context, model)
  ) {
    return []
  }
  if (nestedValue === undefined) throw processError(process.error.EmptyAttributeContextValue, {}, { attr: attr.label })
  const parentType = attr.type._class === core.class.ArrOf ? (attr.type as ArrOf<Doc>).of : attr.type
  const targetClass = parentType._class === core.class.RefTo ? (parentType as RefTo<Doc>).to : parentType._class
  const refs = Array.isArray(nestedValue) ? nestedValue : [nestedValue]
  const target = await control.client.findAll(targetClass, {
    _id: { $in: refs }
  })
  if (target.length === 0) throw processError(process.error.RelatedObjectNotFound, {}, { attr: attr.label })
  const realKey = resolveAttributeId(_process, context.key)
  const nested = hierarchy.findAttribute(targetClass, realKey)
  const key = checkMixinKey(realKey, targetClass, hierarchy)
  if (context.sourceFunction !== undefined) {
    const transform = control.client.getModel().findObject(context.sourceFunction.func)
    if (transform === undefined) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    if (!control.client.getHierarchy().hasMixin(transform, serverProcess.mixin.FuncImpl)) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    const funcImpl = control.client.getHierarchy().as(transform, serverProcess.mixin.FuncImpl)
    const f = await getResource(funcImpl.func)
    const reduced = await f(target, context.sourceFunction.props, control, execution)
    const val = Array.isArray(reduced) ? reduced.map((v) => getObjectValue(key, v)) : getObjectValue(key, reduced)
    if (val == null) {
      throw processError(
        process.error.EmptyRelatedObjectValue,
        {},
        { parent: attr.label, attr: nested?.label ?? getEmbeddedLabel(context.key) }
      )
    }
    return val
  }
  const val = Array.isArray(nestedValue) ? target.map((v) => getObjectValue(key, v)) : getObjectValue(key, target[0])
  if (val == null) {
    throw processError(
      process.error.EmptyRelatedObjectValue,
      {},
      { parent: attr.label, attr: nested?.label ?? getEmbeddedLabel(context.key) }
    )
  }
  return val
}

async function getRelationValue (
  control: ProcessControl,
  execution: Execution,
  context: SelectedRelation
): Promise<any> {
  const model = control.client.getModel()
  const _process = model.findObject(execution.process)
  if (_process === undefined) throw processError(process.error.ObjectNotFound, { _id: execution.process })
  const realAssociation = resolveAttributeId(_process, context.association)
  const assoc = model.findObject(realAssociation)
  if (assoc === undefined) throw processError(process.error.RelationNotExists, {})
  const aggregate = assoc.type === '1:N' && hasArrayAggregate(context, model)
  if (aggregate && context.direction === 'A') {
    throw processError(process.error.AggregateRequiresManyRelation)
  }
  const targetClass = context.direction === 'A' ? assoc.classA : assoc.classB
  const q = context.direction === 'A' ? { docB: execution.card } : { docA: execution.card }
  const relations = await control.client.findAll(core.class.Relation, { association: assoc._id, ...q })
  const name = context.direction === 'A' ? assoc.nameA : assoc.nameB
  // Plain 1:N selectors retain their historical result shape.
  const shouldBeArray = assoc.type === 'N:N' || (assoc.type === '1:N' && (aggregate || context.direction === 'A'))
  if (relations.length === 0) {
    if (shouldBeArray) return []
    throw processError(process.error.RelatedObjectNotFound, { attr: name })
  }
  const sourceClass: Ref<Class<Doc>> = context.relationAttr === true ? assoc._id : targetClass
  let target: Doc[]
  if (context.relationAttr === true) {
    target = relations
  } else {
    const ids = relations.map((it) => {
      return context.direction === 'A' ? it.docA : it.docB
    })
    target = await control.client.findAll(targetClass, { _id: { $in: ids } })
    if (target.length === 0) throw processError(process.error.RelatedObjectNotFound, { attr: context.name })
  }
  const realKey = resolveAttributeId(_process, context.key)
  const hierarchy = control.client.getHierarchy()
  const hasSourceClass = typeof hierarchy.hasClass !== 'function' || hierarchy.hasClass(sourceClass)
  const attr = realKey !== '' && hasSourceClass ? hierarchy.findAttribute(sourceClass, realKey) : undefined
  const key = hasSourceClass ? checkMixinKey(realKey, sourceClass, hierarchy) : realKey
  if (context.sourceFunction !== undefined) {
    const transform = model.findObject(context.sourceFunction.func)
    if (transform === undefined) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    if (!control.client.getHierarchy().hasMixin(transform, serverProcess.mixin.FuncImpl)) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    const funcImpl = control.client.getHierarchy().as(transform, serverProcess.mixin.FuncImpl)
    const f = await getResource(funcImpl.func)
    const reduced = await f(target, context.sourceFunction.props, control, execution)
    const val = Array.isArray(reduced) ? reduced.map((v) => getObjectValue(key, v)) : getObjectValue(key, reduced)
    if (val == null) {
      throw processError(
        process.error.EmptyRelatedObjectValue,
        { parent: name },
        { attr: attr?.label ?? getEmbeddedLabel(context.name) }
      )
    }
    return val
  }
  const val = shouldBeArray ? target.map((v) => getObjectValue(key, v)) : getObjectValue(key, target[0])
  if (val == null) {
    throw processError(
      process.error.EmptyRelatedObjectValue,
      { parent: name },
      { attr: attr?.label ?? getEmbeddedLabel(context.name) }
    )
  }
  return val
}

async function getFunctionValue (
  control: ProcessControl,
  execution: Execution,
  context: SelectedContextFunc
): Promise<any> {
  const func = control.client.getModel().findObject(context.func)
  if (func === undefined) throw processError(process.error.MethodNotFound, { methodId: context.func }, {}, true)
  const impl = control.client.getHierarchy().as(func, serverProcess.mixin.FuncImpl)
  if (impl === undefined) throw processError(process.error.MethodNotFound, { methodId: context.func }, {}, true)
  const f = await getResource(impl.func)
  const res = await f(null, context.props, control, execution)
  if (context.sourceFunction !== undefined) {
    const transform = control.client.getModel().findObject(context.sourceFunction.func)
    if (transform === undefined) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    if (!control.client.getHierarchy().hasMixin(transform, serverProcess.mixin.FuncImpl)) {
      throw processError(process.error.MethodNotFound, { methodId: context.sourceFunction.func }, {}, true)
    }
    const funcImpl = control.client.getHierarchy().as(transform, serverProcess.mixin.FuncImpl)
    const f = await getResource(funcImpl.func)
    const val = await f(res, context.sourceFunction.props, control, execution)
    if (val == null && context.func !== process.function.EmptyValue) {
      throw processError(process.error.EmptyFunctionResult, {}, { func: func.label })
    }
    return val
  }
  if (res == null && context.func !== process.function.EmptyValue) {
    throw processError(process.error.EmptyFunctionResult, {}, { func: func.label })
  }
  return res
}

function getUserRequestValue (control: ProcessControl, execution: Execution, context: SelectedUserRequest): any {
  const userContext = execution.context[context.id]
  if (userContext !== undefined) return userContext
  const attr = control.client.getHierarchy().findAttribute(context._class, context.key)
  throw processError(
    process.error.UserRequestedValueNotProvided,
    {},
    { attr: attr?.label ?? getEmbeddedLabel(context.key) }
  )
}

async function getExecutionContextValue (
  control: ProcessControl,
  execution: Execution,
  context: SelectedExecutionContext
): Promise<any> {
  const userContext = execution.context[context.id]
  const _process = control.client.getModel().findObject(execution.process)
  const processContext = _process?.context?.[context.id]
  if (userContext !== undefined) {
    if (context.key == null || context.key === '' || context.key === '_id') return userContext
    if (processContext !== undefined) {
      let contextVal =
        typeof userContext === 'object' && userContext !== null
          ? userContext
          : (control.cache.get(userContext) ??
            (await control.client.findOne(processContext?._class, { _id: userContext })))
      if (contextVal === undefined && processContext._class === process.class.ProcessToDo) {
        contextVal = await control.client.findOne(process.class.ProcessToDo, {
          execution: execution._id,
          group: userContext
        })
      }
      if (contextVal !== undefined) {
        const val = getValue(control, execution, context.key, contextVal)
        return val
      }
    }
  }
  throw processError(process.error.ContextValueNotProvided, { name: processContext?.name ?? context.id })
}
