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

import card, { type MasterTag } from '@hcengineering/card'
import core, {
  type AnyAttribute,
  type ArrOf,
  type Class,
  type Doc,
  type Hierarchy,
  type Ref,
  toRank,
  type Type
} from '@hcengineering/core'
import { type IntlString, translate } from '@hcengineering/platform'
import { parseContext, type SelectedUserRequest, type Step } from '@hcengineering/process'
import { type AttributeType, buildAttributeType } from '../shared'
import type { ProcessPlannerContext } from './input-types'

export async function translateLabel (label: IntlString | undefined, fallback: string): Promise<string> {
  if (label === undefined) return fallback
  try {
    const value = await translate(label, {})
    return typeof value === 'string' && value !== '' ? value : fallback
  } catch {
    return fallback
  }
}

export function wrapArrayType (type: Type<any>): Type<any> {
  const res: ArrOf<Type<any>> = {
    _class: core.class.ArrOf,
    label: core.string.Array,
    of: type
  }
  return res
}

export function isMasterTagClass (clazz: Class<Doc> | undefined): clazz is MasterTag {
  return clazz !== undefined && clazz._class === card.class.MasterTag
}

export function isBaseTypeWithSubtypes (hierarchy: Hierarchy, type: Ref<Class<Doc>>): boolean {
  const clazz = hierarchy.findClass(type)
  if (!isMasterTagClass(clazz) || clazz.baseType !== true) return false
  try {
    return hierarchy.getDescendants(type).some((descendant) => {
      if (descendant === type || hierarchy.isMixin(descendant)) return false
      const descendantClass = hierarchy.findClass(descendant)
      return isMasterTagClass(descendantClass) && descendantClass.removed !== true
    })
  } catch {
    return false
  }
}

export function rankAttribute (attribute: AnyAttribute | undefined): string {
  return attribute === undefined ? '' : (attribute.rank ?? toRank(attribute._id) ?? '')
}

export function sortAttributes (attributes: AnyAttribute[]): AnyAttribute[] {
  const arr = [...attributes]
  arr.sort((a, b) => rankAttribute(a).localeCompare(rankAttribute(b)))
  return arr
}

export function isNullableAttribute (attribute: AnyAttribute): boolean {
  if (attribute.required !== true) return true
  const type = attribute.type._class === core.class.ArrOf ? (attribute.type as ArrOf<unknown>).of : attribute.type
  return type._class !== core.class.EnumOf && type._class !== core.class.RefTo
}

export async function typeDescriptor (ctx: ProcessPlannerContext, type: Type<any> | undefined): Promise<AttributeType> {
  if (type === undefined) return { kind: 'unknown' }
  return await buildAttributeType(ctx.hierarchy, ctx.model, type)
}
export interface ActionRequestContext {
  virtualContext?: SelectedUserRequest
  virtualKey: string
}

export function getVirtualRequestContext (action: Step<Doc>): ActionRequestContext {
  if (action.params.requiredFields !== undefined) {
    return {
      virtualContext: parseContext(action.params.requiredFields) as SelectedUserRequest | undefined,
      virtualKey: 'requiredFields'
    }
  }
  if (action.params.requiredProperties !== undefined) {
    return {
      virtualContext: parseContext(action.params.requiredProperties) as SelectedUserRequest | undefined,
      virtualKey: 'requiredProperties'
    }
  }
  return { virtualKey: '' }
}

export function getActionUserRequestInputs (
  action: Step<Doc>,
  shouldSkip?: (input: SelectedUserRequest) => boolean
): SelectedUserRequest[] {
  const inputs: SelectedUserRequest[] = []
  const seenInputIds = new Set<string>()
  const addInput = (context: SelectedUserRequest): void => {
    if (shouldSkip?.(context) === true) return
    if (seenInputIds.has(context.id)) return
    seenInputIds.add(context.id)
    inputs.push(context)
  }
  for (const key in action.params) {
    if (key === 'requiredFields' || key === 'requiredProperties') continue
    const value = action.params[key]
    if (typeof value === 'string') {
      const context = parseContext(value)
      if (context?.type === 'userRequest') addInput(context)
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      for (const element of Object.values(value)) {
        const context = parseContext(element)
        if (context?.type === 'userRequest') addInput(context)
      }
    }
  }
  return inputs
}
