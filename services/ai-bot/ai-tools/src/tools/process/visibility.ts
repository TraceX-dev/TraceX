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
  type AttachedDoc,
  type Class,
  type Collection,
  type Doc,
  Hierarchy,
  isAttributeVisible,
  type Ref,
  type RefTo,
  type Type
} from '@hcengineering/core'
import { isEmptyMarkup } from '@hcengineering/text-core'
import view, { type AttributeCategory } from '@hcengineering/view'
import type { ContextId } from '@hcengineering/process'
import type { ResolvedUserResult } from './selection-space'

export interface AttributePresentation {
  attrClass: Ref<Class<Doc>>
  category: AttributeCategory
}

export function getAttributePresentation (hierarchy: Hierarchy, type: Type<any>): AttributePresentation {
  let attrClass = type._class
  let category: AttributeCategory = 'attribute'
  if (hierarchy.isDerived(attrClass, core.class.RefTo)) {
    attrClass = (type as RefTo<Doc>).to
    category = 'object'
  }
  if (hierarchy.isDerived(attrClass, core.class.TypeMarkup)) {
    category = 'inplace'
  }
  if (hierarchy.isDerived(attrClass, core.class.TypeCollaborativeDoc)) {
    category = 'inplace'
  }
  if (hierarchy.isDerived(attrClass, core.class.Collection)) {
    attrClass = (type as Collection<AttachedDoc>).of
    category = 'collection'
  }
  if (hierarchy.isDerived(attrClass, core.class.ArrOf)) {
    const of = (type as ArrOf<Doc>).of
    attrClass = of._class === core.class.RefTo ? (of as RefTo<Doc>).to : of._class
    category = 'array'
  }
  return { attrClass, category }
}

export function getAttrEditor (type: Type<any>, hierarchy: Hierarchy): unknown {
  const presentation = getAttributePresentation(hierarchy, type)
  let editor: { inlineEditor?: unknown } | undefined
  switch (presentation.category) {
    case 'collection': {
      editor = hierarchy.classHierarchyMixin(presentation.attrClass, view.mixin.CollectionEditor)
      break
    }
    case 'array': {
      editor = hierarchy.classHierarchyMixin(presentation.attrClass, view.mixin.ArrayEditor)
      break
    }
    default: {
      editor = hierarchy.classHierarchyMixin(presentation.attrClass, view.mixin.AttributeEditor)
      break
    }
  }
  return editor?.inlineEditor
}

export function isRequiredValueFilled (value: unknown, type?: Type<unknown>): boolean {
  if (value == null) return false
  if (Array.isArray(value)) return value.length > 0
  if (type?._class === core.class.TypeMarkup) {
    return typeof value === 'string' && !isEmptyMarkup(value)
  }
  if (typeof value === 'string') return value.trim().length > 0
  return true
}

export function getVisibleResults (
  results: ResolvedUserResult[],
  values: Record<ContextId, unknown>,
  hierarchy: Hierarchy,
  doc: Doc
): ResolvedUserResult[] {
  if (!results.some(({ attribute }) => attribute?.visibleIf != null)) return results

  const draft = { ...Hierarchy.toDoc(doc) }
  for (const { attribute, _id } of results) {
    if (attribute === undefined) continue
    const { attributeOf, name } = attribute
    const value = values[_id]
    if (hierarchy.isMixin(attributeOf)) {
      const mixin = Reflect.get(draft, attributeOf)
      Object.assign(draft, { [attributeOf]: { ...mixin, [name]: value } })
    } else {
      Object.assign(draft, { [name]: value })
    }
  }
  return results.filter(({ attribute }) => attribute === undefined || isAttributeVisible(hierarchy, attribute, draft))
}
