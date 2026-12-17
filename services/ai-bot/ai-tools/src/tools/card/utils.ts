//
// Copyright © 2026 TraceX.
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

import { type PlatformContext } from '@hcengineering/ai-core'
import card, { type CardSpace, type MasterTag, type Tag } from '@hcengineering/card'
import core, { ClassifierKind, type AnyAttribute, type Hierarchy, type Ref } from '@hcengineering/core'

const systemFields = new Set([
  '_id',
  '_class',
  'id',
  'space',
  'modifiedOn',
  'modifiedBy',
  'createdOn',
  'createdBy',
  'rank',
  'title',
  'content',
  'version',
  'icon',
  'color',
  'todos',
  'comments',
  'parentInfo',
  'blobs',
  'children',
  'attachments',
  'peerId',
  'readonlySections',
  'readonlyFields',
  '%hash%'
])

const SEPARATE_CREATE_FIELDS = new Set(['title', 'space', 'content', 'parent'])

/** Returns the required attributes shown in the card creation form, excluding its separate inputs. */
export function getRequiredCardCreateAttributes (
  hierarchy: Hierarchy,
  masterTagId: Ref<MasterTag>
): Map<string, AnyAttribute> {
  const docAttributes = hierarchy.getAllAttributes(core.class.AttachedDoc)
  return new Map(
    Array.from(hierarchy.getAllAttributes(masterTagId, card.class.Card)).filter(
      ([key, attr]) =>
        attr.required === true &&
        attr.hidden !== true &&
        attr.showInCreate === true &&
        !isReadonlyAttribute(attr) &&
        !SEPARATE_CREATE_FIELDS.has(key) &&
        (!docAttributes.has(key) || attr.editor !== undefined) &&
        !hierarchy.isDerived(attr.type._class, core.class.Collection)
    )
  )
}

export function isSystemAttribute (attr: AnyAttribute): boolean {
  return systemFields.has(attr.name)
}

export function isCollaborativeAttribute (attr: AnyAttribute): boolean {
  return attr.type._class === core.class.TypeCollaborativeDoc
}

export function isReadonlyAttribute (attr: AnyAttribute): boolean {
  return attr.readonly === true || attr.automationOnly === true || attr.type._class === core.class.TypeIdentifier
}

/** Checks the card type hierarchy and the space's enabled root types for card creation. */
export function isCreatableCardType (hierarchy: Hierarchy, type: MasterTag, space?: CardSpace): boolean {
  return isCardTypeAvailable(hierarchy, type, space) && !hasActiveSubtypes(hierarchy, type)
}

/** Allows a change to an available type, including a return from one of its subtypes. */
export function isCardTypeChangeAllowed (
  hierarchy: Hierarchy,
  type: MasterTag,
  space: CardSpace,
  current: Ref<MasterTag>
): boolean {
  return (
    isCardTypeAvailable(hierarchy, type, space) &&
    (type._id === current || hierarchy.isDerived(current, type._id) || !hasActiveSubtypes(hierarchy, type))
  )
}

function isCardTypeAvailable (hierarchy: Hierarchy, type: MasterTag, space?: CardSpace): boolean {
  if (type.kind !== ClassifierKind.CLASS || type.removed === true || !hierarchy.isDerived(type._id, card.class.Card)) {
    return false
  }

  const ancestors = hierarchy.getAncestors(type._id)
  const rootType = ancestors[ancestors.indexOf(card.class.Card) - 1]
  return rootType !== undefined && (space === undefined || space.types?.includes(rootType))
}

function hasActiveSubtypes (hierarchy: Hierarchy, type: MasterTag): boolean {
  return (
    type.baseType === true &&
    hierarchy.getDescendants(type._id).some((id) => {
      if (id === type._id || hierarchy.isMixin(id)) return false
      const subtype: MasterTag | undefined = hierarchy.findClass(id)
      return subtype?._class === card.class.MasterTag && subtype.removed !== true
    })
  )
}

export function attributesForOwner (
  toolCtx: PlatformContext,
  ownerId: Ref<MasterTag | Tag>,
  includeHidden: boolean,
  includeReadonly: boolean
): AnyAttribute[] {
  const { hierarchy } = toolCtx

  const attrs = hierarchy.isMixin(ownerId)
    ? hierarchy.getOwnAttributes(ownerId)
    : hierarchy.getAllAttributes(ownerId, core.class.Doc)

  const result: AnyAttribute[] = []

  for (const [, attr] of attrs) {
    const hidden = attr.hidden === true
    const readonly = isReadonlyAttribute(attr)

    if (!includeHidden && hidden) continue
    if (!includeReadonly && readonly) continue
    if (isSystemAttribute(attr)) continue
    if (isCollaborativeAttribute(attr)) continue

    result.push(attr)
  }

  return result
}
