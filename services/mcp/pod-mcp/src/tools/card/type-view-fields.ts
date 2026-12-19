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

import core, { type Class, type Doc, type Hierarchy, type Ref, type RefTo } from '@hcengineering/core'
import view, { type Viewlet } from '@hcengineering/view'
import { CardTypeError } from './type-access'

type ViewField = Viewlet['config'][number]

function fieldKey (field: ViewField): string {
  return typeof field === 'string' ? field : field.key
}

function isLayoutEntry (viewlet: Viewlet, field: ViewField): boolean {
  return (
    (typeof field !== 'string' && field.displayProps?.grow === true) ||
    viewlet.configOptions?.hiddenKeys?.includes(fieldKey(field)) === true
  )
}

export function describeViewFields (viewlet: Viewlet): Array<Record<string, unknown>> {
  return viewlet.config.map((field, index) => ({
    index,
    key: fieldKey(field),
    editable: !isLayoutEntry(viewlet, field),
    ...(typeof field === 'string' ? {} : { label: field.label })
  }))
}

function resolveNewField (hierarchy: Hierarchy, viewlet: Viewlet, key: string): ViewField {
  const [first, second, ...rest] = key.split('.')
  const _class = viewlet.attachTo
  const lookup = first === '$lookup'
  const owner = second !== undefined && !lookup ? (first as Ref<Class<Doc>>) : _class
  const name = second ?? first
  const attribute = hierarchy.findAttribute(owner, name)
  const applicable =
    owner === _class ||
    (hierarchy.hasClass(owner) &&
      (hierarchy.isDerived(owner, _class) ||
        (hierarchy.isMixin(owner) && hierarchy.isDerived(_class, hierarchy.getBaseClass(owner)))))
  const reference = attribute !== undefined && hierarchy.isDerived(attribute.type._class, core.class.RefTo)
  if (
    key !== '' &&
    (rest.length > 0 ||
      !applicable ||
      attribute === undefined ||
      attribute.hidden === true ||
      (lookup && (second === undefined || !reference)))
  ) {
    throw new CardTypeError('invalid_view_field', `Use a field key on this card type or an existing view entry: ${key}`)
  }
  // Reference fields without their own attribute presenter are rendered through a lookup in the view editor.
  const resolved =
    owner === _class &&
    reference &&
    attribute !== undefined &&
    hierarchy.classHierarchyMixin((attribute.type as RefTo<Doc>).to, view.mixin.AttributePresenter) === undefined
      ? `$lookup.${name}`
      : key
  if ([key, resolved, name].some((value) => viewlet.configOptions?.hiddenKeys?.includes(value) === true)) {
    throw new CardTypeError('invalid_view_field', `This view does not expose the field ${key}.`)
  }
  const extra = viewlet.configOptions?.extraProps
  return extra === undefined ? resolved : { ...extra, key: resolved }
}

export function buildViewFieldConfig (
  hierarchy: Hierarchy,
  viewlet: Viewlet,
  fields: Array<string | number>
): Viewlet['config'] {
  const editable = viewlet.config.map((field) => !isLayoutEntry(viewlet, field))
  const indexesByKey = new Map<string, number[]>()
  for (const [index, field] of viewlet.config.entries()) {
    if (!editable[index]) continue
    const key = fieldKey(field)
    const indexes = indexesByKey.get(key) ?? []
    indexes.push(index)
    indexesByKey.set(key, indexes)
  }
  const usedIndexes = new Set<number>()
  const addedKeys = new Set<string>()
  const selected = fields.map((selector) => {
    if (typeof selector === 'string') {
      let indexes = indexesByKey.get(selector)
      if (indexes === undefined) {
        const field = resolveNewField(hierarchy, viewlet, selector)
        const key = fieldKey(field)
        indexes = indexesByKey.get(key)
        if (indexes === undefined) {
          if (addedKeys.has(key)) {
            throw new CardTypeError('duplicate_view_field', `Include ${JSON.stringify(key)} only once.`)
          }
          addedKeys.add(key)
          return field
        }
      }
      if (indexes.length > 1) {
        throw new CardTypeError(
          'ambiguous_view_field',
          `Select the view entry by index for key ${JSON.stringify(selector)}.`
        )
      }
      selector = indexes[0]
    }
    if (!editable[selector] || usedIndexes.has(selector)) {
      throw new CardTypeError(
        'invalid_view_field_index',
        `Use each editable view entry index at most once: ${selector}`
      )
    }
    usedIndexes.add(selector)
    return viewlet.config[selector]
  })

  // Keep structural entries at their current positions among the editable fields.
  let index = 0
  const result: Viewlet['config'] = []
  for (const [position, field] of viewlet.config.entries()) {
    if (!editable[position]) result.push(field)
    else if (index < selected.length) result.push(selected[index++])
  }
  result.push(...selected.slice(index))
  return result
}
