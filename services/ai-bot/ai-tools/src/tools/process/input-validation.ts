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
  type ArrOf,
  type Class,
  ClassifierKind,
  type Doc,
  type DocumentQuery,
  type EnumOf,
  matchQuery,
  type Ref,
  type RefTo,
  type Type
} from '@hcengineering/core'
import { getEnumValues } from '../shared'
import type { InvalidProcessInput, PlannedField, ProcessPlannerContext } from './input-types'
import { isBaseTypeWithSubtypes, isMasterTagClass, isNullableAttribute } from './input-utils'
import { isRequiredValueFilled } from './visibility'

export async function validateTypedValue (
  ctx: ProcessPlannerContext,
  type: Type<any> | undefined,
  value: unknown,
  docQuery?: DocumentQuery<Doc>,
  arrayIndex?: number
): Promise<InvalidProcessInput | undefined> {
  if (value === undefined || value === null) return undefined
  if (type === undefined) return undefined

  if (type._class === core.class.ArrOf || ctx.hierarchy.isDerived(type._class, core.class.ArrOf)) {
    if (!Array.isArray(value)) {
      return { key: '', reason: 'expected_array', message: 'Expected an array of values.' }
    }
    for (const [index, item] of value.entries()) {
      const invalid = await validateTypedValue(ctx, (type as ArrOf<Type<unknown>>).of, item, docQuery, index)
      if (invalid !== undefined) return invalid
    }
    return undefined
  }

  if (type._class === core.class.EnumOf || ctx.hierarchy.isDerived(type._class, core.class.EnumOf)) {
    const allowedValues = getEnumValues(ctx.model, type as EnumOf)
    if (allowedValues === undefined) {
      return {
        key: '',
        reason: 'select_options_unavailable',
        message: 'Select options are unavailable in the field metadata.'
      }
    }
    if (typeof value !== 'string' || !allowedValues.includes(value)) {
      return {
        key: '',
        reason: 'invalid_select_option',
        message: 'Use an exact Select value from the allowed options.',
        allowedValues,
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (type._class === core.class.RefTo || ctx.hierarchy.isDerived(type._class, core.class.RefTo)) {
    const target = (type as RefTo<Doc>).to
    if (target === undefined || ctx.hierarchy.findClass(target) === undefined) {
      return {
        key: '',
        reason: 'reference_target_unavailable',
        message: 'The target class or mixin is unavailable in the field metadata.'
      }
    }
    if (typeof value !== 'string' || value.trim() === '') {
      return {
        key: '',
        reason: 'expected_reference_id',
        message: 'Expected a Reference object ID.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    const doc = await ctx.client.findOne(target, { _id: value as Ref<Doc> })
    if (
      doc === undefined ||
      !(ctx.hierarchy.isMixin(target)
        ? ctx.hierarchy.hasMixin(doc, target)
        : ctx.hierarchy.isDerived(doc._class, target))
    ) {
      return {
        key: '',
        reason: 'reference_not_found',
        message: `No accessible object of class or mixin ${target} has this ID.`,
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    if (
      docQuery !== undefined &&
      Object.keys(docQuery).length > 0 &&
      matchQuery([doc], docQuery, doc._class, ctx.hierarchy, true).length === 0
    ) {
      return {
        key: '',
        reason: 'selection_not_allowed',
        message: 'The referenced object is outside the allowed selection.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  const typeClass = type._class
  if (
    typeClass === core.class.TypeString ||
    typeClass === core.class.TypeIdentifier ||
    typeClass === core.class.TypePersonId ||
    typeClass === core.class.TypeAccountUuid ||
    typeClass === core.class.TypeHyperlink ||
    typeClass === core.class.TypeIntlString ||
    typeClass === core.class.TypeRank ||
    typeClass === core.class.TypeBlob ||
    typeClass === core.class.TypeRelation ||
    typeClass === core.class.TypeMarkup ||
    typeClass === core.class.TypeCollaborativeDoc
  ) {
    if (typeof value !== 'string') {
      return {
        key: '',
        reason: 'expected_string',
        message: 'Expected a string value.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (
    typeClass === core.class.TypeNumber ||
    typeClass === core.class.TypeFileSize ||
    typeClass === core.class.TypeDate ||
    typeClass === core.class.TypeTimestamp
  ) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return {
        key: '',
        reason: 'expected_number',
        message: 'Expected a finite numeric value.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (typeClass === core.class.TypeBoolean) {
    if (typeof value !== 'boolean') {
      return {
        key: '',
        reason: 'expected_boolean',
        message: 'Expected a boolean value.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (typeClass === core.class.TypeRecord || typeClass === core.class.TypeRelatedDocument) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {
        key: '',
        reason: 'expected_object',
        message:
          typeClass === core.class.TypeRelatedDocument
            ? 'Expected an object with document reference fields.'
            : 'Expected an object value.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    if (
      typeClass === core.class.TypeRelatedDocument &&
      (typeof (value as Record<string, unknown>)._id !== 'string' ||
        typeof (value as Record<string, unknown>)._class !== 'string')
    ) {
      return {
        key: '',
        reason: 'expected_related_document',
        message: 'Expected an object with string _id and _class fields.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (typeClass === core.class.Collection) {
    if (!Array.isArray(value)) {
      return {
        key: '',
        reason: 'expected_array',
        message: 'Expected an array of values.',
        ...(arrayIndex === undefined ? {} : { index: arrayIndex })
      }
    }
    return undefined
  }

  if (typeClass === core.class.TypeAny) {
    return undefined
  }

  return {
    key: '',
    reason: 'unsupported_type',
    message: `Value type ${typeClass} is not supported by MCP input validation.`,
    ...(arrayIndex === undefined ? {} : { index: arrayIndex })
  }
}

export async function validateFieldValue (
  ctx: ProcessPlannerContext,
  field: PlannedField,
  value: unknown
): Promise<InvalidProcessInput | undefined> {
  if (field.rule.special === 'class') {
    if (typeof value !== 'string' || value.trim() === '') {
      return { key: field.key, reason: 'required_value_missing', message: 'Required value must not be empty.' }
    }
    const classId = value as Ref<Class<Doc>>
    const clazz = ctx.hierarchy.findClass(classId)
    if (
      !isMasterTagClass(clazz) ||
      ctx.hierarchy.isMixin(classId) ||
      clazz.kind !== ClassifierKind.CLASS ||
      clazz.label === undefined ||
      clazz.removed === true
    ) {
      return { key: field.key, reason: 'invalid_class', message: 'Choose an active card master tag class.' }
    }
    const parent = field.rule.classParent
    if (parent === undefined || value === parent || !ctx.hierarchy.isDerived(classId, parent)) {
      return {
        key: field.key,
        reason: 'invalid_class',
        message: 'Choose a subtype derived from the requested master tag class.'
      }
    }
    if (isBaseTypeWithSubtypes(ctx.hierarchy, classId)) {
      return {
        key: field.key,
        reason: 'invalid_class',
        message: 'Choose a concrete subtype; base master tags with active subtypes are not allowed.'
      }
    }
    return undefined
  }

  if (value === null) {
    if (field.rule.required) {
      return { key: field.key, reason: 'required_value_missing', message: 'Required value must not be empty.' }
    }
    if (field.rule.attribute !== undefined && !isNullableAttribute(field.rule.attribute)) {
      return { key: field.key, reason: 'null_not_allowed', message: 'This field does not accept null.' }
    }
    return undefined
  }

  if (field.rule.type !== undefined) {
    if (field.rule.required && !isRequiredValueFilled(value, field.rule.type)) {
      return { key: field.key, reason: 'required_value_missing', message: 'Required value must not be empty.' }
    }
    const invalid = await validateTypedValue(ctx, field.rule.type, value, field.rule.docQuery)
    if (invalid !== undefined) return { ...invalid, key: field.key }
  }
  return undefined
}
