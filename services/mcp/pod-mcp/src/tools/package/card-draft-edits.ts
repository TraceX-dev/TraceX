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
import core, { ClassifierKind, toRank, type MeasureContext } from '@hcengineering/core'
import {
  DefinitionPackageError,
  withDefinitionPackageDependencies,
  type DefinitionPackageRelease
} from '@hcengineering/marketplace'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { exportAuthoringModel, type AuthoringNativeDocument } from '@hcengineering/process'
import { genRanks } from '@hcengineering/rank'
import view from '@hcengineering/view'
import type { JsonSchemaType } from '@modelcontextprotocol/server'
import type { WorkspaceConnection } from '../../workspace'
import { cardIconSchema, resolveCardIcon, type CardIconInput } from '../card/type-icons'

type CardDraftEdit =
  | { operation: 'createType', memberId: string, name: string, parentId?: string, description?: string }
  | { operation: 'setIcon', memberId: string, icon: CardIconInput }
  | { operation: 'setTagParent', memberId: string, parentId: string }
  | { operation: 'moveField', memberId: string, key: string, beforeKey?: string, afterKey?: string }
  | { operation: 'setFieldRequired', memberId: string, key: string, required: boolean }

export interface CardDraftEditInput {
  workspace: string
  draftId: string
  expectedRevision: number
  edits: CardDraftEdit[]
  review?: string
}

const memberId = { type: 'string', minLength: 1, description: 'Card type or tag block name from the draft source.' }
const key = { type: 'string', minLength: 1, description: 'Stored field name from the draft source.' }

export const cardDraftEditsSchema: JsonSchemaType = {
  type: 'array',
  minItems: 1,
  maxItems: 50,
  items: {
    oneOf: [
      {
        type: 'object',
        properties: {
          operation: { const: 'createType' },
          memberId: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]*$' },
          name: { type: 'string', pattern: '\\S', maxLength: 200 },
          description: { type: 'string', maxLength: 4000 },
          parentId: memberId
        },
        required: ['operation', 'memberId', 'name'],
        additionalProperties: false
      },
      {
        type: 'object',
        properties: { operation: { const: 'setIcon' }, memberId, icon: cardIconSchema },
        required: ['operation', 'memberId', 'icon'],
        additionalProperties: false
      },
      {
        type: 'object',
        properties: { operation: { const: 'setTagParent' }, memberId, parentId: memberId },
        required: ['operation', 'memberId', 'parentId'],
        additionalProperties: false
      },
      {
        type: 'object',
        properties: { operation: { const: 'moveField' }, memberId, key, beforeKey: key, afterKey: key },
        required: ['operation', 'memberId', 'key'],
        oneOf: [{ required: ['beforeKey'] }, { required: ['afterKey'] }],
        additionalProperties: false
      },
      {
        type: 'object',
        properties: { operation: { const: 'setFieldRequired' }, memberId, key, required: { type: 'boolean' } },
        required: ['operation', 'memberId', 'key', 'required'],
        additionalProperties: false
      }
    ]
  }
}

function draftOwner (
  documents: Map<string, AuthoringNativeDocument>,
  id: string,
  path: string
): AuthoringNativeDocument {
  const doc = documents.get(id)
  if ((doc?._class !== card.class.MasterTag && doc?._class !== card.class.Tag) || doc.removed === true) {
    throw new DefinitionPackageError(path, 'Use an active card type or tag block name from this draft.')
  }
  return doc
}

function createType (
  documents: Map<string, AuthoringNativeDocument>,
  edit: Extract<CardDraftEdit, { operation: 'createType' }>,
  path: string
): void {
  if (documents.has(edit.memberId)) {
    throw new DefinitionPackageError(`${path}.memberId`, 'This block name is already used.')
  }
  const parent = edit.parentId === undefined ? undefined : draftOwner(documents, edit.parentId, `${path}.parentId`)
  if (parent !== undefined && parent._class !== card.class.MasterTag) {
    throw new DefinitionPackageError(`${path}.parentId`, 'Use a card type block as the parent.')
  }
  const name = edit.name.trim()
  if (name === '') throw new DefinitionPackageError(`${path}.name`, 'Provide a card type name.')
  documents.set(edit.memberId, {
    _id: edit.memberId,
    _class: card.class.MasterTag,
    space: core.space.Model,
    kind: ClassifierKind.CLASS,
    extends: parent?._id ?? card.class.Card,
    label: getEmbeddedLabel(name),
    description: edit.description?.trim() || undefined,
    icon: parent?.icon ?? card.icon.MasterTag,
    color: parent?.color
  })
}

function tagRoot (
  documents: Map<string, AuthoringNativeDocument>,
  start: string,
  path: string,
  moving?: string
): string {
  let id = start
  const visited = new Set<string>()
  while (true) {
    if (id === moving || visited.has(id)) {
      throw new DefinitionPackageError(path, 'The tag hierarchy would contain a cycle.')
    }
    const node = documents.get(id)
    if (node === undefined || (node._class === card.class.MasterTag && node.removed !== true)) return id
    if (node._class !== card.class.Tag || node.removed === true || typeof node.extends !== 'string') {
      throw new DefinitionPackageError(path, 'The tag must have a parent within its card type hierarchy.')
    }
    visited.add(id)
    id = node.extends
  }
}

function rank (doc: AuthoringNativeDocument): string {
  return typeof doc.rank === 'string' ? doc.rank : (toRank(doc._id) ?? '')
}

function moveField (
  fields: AuthoringNativeDocument[],
  field: AuthoringNativeDocument,
  edit: Extract<CardDraftEdit, { operation: 'moveField' }>,
  path: string
): void {
  const anchor = edit.beforeKey ?? edit.afterKey
  const siblings = fields.filter((candidate) => candidate !== field).sort((a, b) => rank(a).localeCompare(rank(b)))
  const index = siblings.findIndex((candidate) => candidate.name === anchor)
  if (anchor === undefined || index === -1 || (edit.beforeKey !== undefined && edit.afterKey !== undefined)) {
    throw new DefinitionPackageError(
      path,
      'Supply beforeKey or afterKey for a different field on the same type or tag.'
    )
  }
  siblings.splice(index + (edit.afterKey === undefined ? 0 : 1), 0, field)
  const ranks = genRanks(siblings.length)
  siblings.forEach((doc, index) => {
    doc.rank = ranks[index]
  })
}

/** Applies ordered card edits in memory and serializes the complete package with its dependency locks. */
export async function editCardDraftSource (
  release: DefinitionPackageRelease,
  edits: readonly CardDraftEdit[],
  connection: WorkspaceConnection,
  ctx: MeasureContext
): Promise<string> {
  if (release.definition.kind !== 'card') {
    throw new DefinitionPackageError('kind', 'Select a card module draft.')
  }
  const documents = new Map(release.definition.docs.map((doc) => [doc._id, { ...doc }]))
  for (const [index, edit] of edits.entries()) {
    const path = `edits[${index}]`
    if (edit.operation === 'createType') {
      createType(documents, edit, path)
      continue
    }
    const owner = draftOwner(documents, edit.memberId, `${path}.memberId`)
    if (edit.operation === 'setIcon') {
      owner.color = await resolveCardIcon(connection, ctx, edit.icon, true)
      owner.icon = view.ids.IconWithEmoji
      continue
    }
    if (edit.operation === 'setTagParent') {
      if (owner._class !== card.class.Tag) throw new DefinitionPackageError(`${path}.memberId`, 'Use a tag block name.')
      const root = tagRoot(documents, owner._id, `${path}.memberId`)
      if (root !== tagRoot(documents, edit.parentId, `${path}.parentId`, owner._id)) {
        throw new DefinitionPackageError(`${path}.parentId`, 'Choose a parent under the same card type.')
      }
      owner.extends = edit.parentId
      continue
    }
    const fields = [...documents.values()].filter(
      (doc) => doc._class === core.class.Attribute && doc.attributeOf === owner._id
    )
    const field = fields.find((doc) => doc.name === edit.key)
    if (field === undefined) {
      throw new DefinitionPackageError(`${path}.key`, 'Use a stored field name owned by this block.')
    }
    if (edit.operation === 'moveField') {
      moveField(fields, field, edit, path)
    } else {
      if (edit.required && (field.formula != null || field.identifierFormat != null)) {
        throw new DefinitionPackageError(
          `${path}.required`,
          'Calculated fields and automatic identifiers cannot be required.'
        )
      }
      field.required = edit.required
    }
  }
  return withDefinitionPackageDependencies(
    exportAuthoringModel([...documents.values()], 'card'),
    release.dependencies ?? {}
  )
}
