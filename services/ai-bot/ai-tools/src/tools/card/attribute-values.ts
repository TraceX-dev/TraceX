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

import { toolFail, toolOk, type PlatformContext } from '@hcengineering/ai-core'
import core, { type AnyAttribute, type ArrOf, type Doc, type EnumOf, type Ref, type RefTo } from '@hcengineering/core'
import { getEnumValues } from '../shared/attribute.type'
import { type AttributeUpdate } from '../shared/attribute.update'
import { isCollaborativeAttribute } from './utils'

interface InvalidValue {
  reason: string
  message: string
  allowedValues?: string[]
  index?: number
}

function getSelectOrReferenceType (attribute: AnyAttribute): AnyAttribute['type'] | undefined {
  const type = attribute.type._class === core.class.ArrOf ? (attribute.type as ArrOf<unknown>).of : attribute.type
  return type._class === core.class.EnumOf || type._class === core.class.RefTo ? type : undefined
}

/** Whether an attribute accepts an explicit null value in a card update. */
export function isNullableCardAttribute (attribute: AnyAttribute): boolean {
  return attribute.required !== true || getSelectOrReferenceType(attribute) === undefined
}

/** Prepare and validate supplied card or tag attributes before any writes. */
export async function prepareCardAttributes (
  toolCtx: PlatformContext,
  attributes: Map<string, AnyAttribute>,
  updates: AttributeUpdate[],
  invalidKeyCode: string,
  tagId?: string
): Promise<ReturnType<typeof toolOk<Record<string, unknown>>> | ReturnType<typeof toolFail>> {
  const entries: Array<[string, unknown]> = []
  for (const { key, value } of updates) {
    const field = tagId === undefined ? key : `${key} on tag ${tagId}`
    const attribute = attributes.get(key)
    if (attribute === undefined) {
      return toolFail(`Attribute ${field} not found`, invalidKeyCode)
    }
    if (attribute.automationOnly === true) {
      return toolFail(`Attribute ${field} can only be set by automation.`, 'automation_only_attribute', {
        details: { key, ...(tagId === undefined ? {} : { tagId }) }
      })
    }
    if (isCollaborativeAttribute(attribute)) {
      return toolFail(`Collaborative attribute ${field} is not supported in attributes`, invalidKeyCode)
    }
    const invalid = await validateValue(toolCtx, attribute, value)
    if (invalid !== undefined) {
      const { message, ...details } = invalid
      return toolFail(`Attribute ${field}: ${message}`, 'invalid_attribute_value', {
        details: { key, ...(tagId !== undefined ? { tagId } : {}), ...details }
      })
    }
    entries.push([key, value])
  }
  return toolOk(Object.fromEntries(entries))
}

async function validateValue (
  toolCtx: PlatformContext,
  attribute: AnyAttribute,
  value: unknown
): Promise<InvalidValue | undefined> {
  if (value === null && isNullableCardAttribute(attribute)) return
  const type = getSelectOrReferenceType(attribute)
  if (type === undefined) return

  const isArray = attribute.type._class === core.class.ArrOf
  if (isArray && !Array.isArray(value)) {
    return { reason: 'expected_array', message: 'Expected an array of field values.' }
  }

  const values: unknown[] = isArray && Array.isArray(value) ? value : [value]
  if (type._class === core.class.EnumOf) {
    const allowedValues = getEnumValues(toolCtx.model, type as EnumOf)
    if (allowedValues === undefined) {
      return { reason: 'select_options_unavailable', message: 'Select options are unavailable in the field metadata.' }
    }
    const index = values.findIndex((item) => typeof item !== 'string' || !allowedValues.includes(item))
    if (index !== -1) {
      return {
        reason: 'invalid_select_option',
        message: 'Use an exact Select value from the allowed options.',
        allowedValues,
        ...(isArray ? { index } : {})
      }
    }
    return
  }

  const target = (type as RefTo<Doc>).to
  const { client, hierarchy } = toolCtx
  if (target === undefined || hierarchy.findClass(target) === undefined) {
    return {
      reason: 'reference_target_unavailable',
      message: 'The target class or mixin is unavailable in the field metadata.'
    }
  }
  for (const [index, id] of values.entries()) {
    const item = isArray ? { index } : {}
    if (typeof id !== 'string' || id.trim() === '') {
      return { reason: 'expected_reference_id', message: 'Expected a Reference object ID.', ...item }
    }
    const doc = await client.findOne(target, { _id: id as Ref<Doc> })
    if (
      doc === undefined ||
      !(hierarchy.isMixin(target) ? hierarchy.hasMixin(doc, target) : hierarchy.isDerived(doc._class, target))
    ) {
      return {
        reason: 'reference_not_found',
        message: `No accessible object of class or mixin ${target} has this ID. Use an ID from object_lookup or ask the user to clarify.`,
        ...item
      }
    }
  }
}
