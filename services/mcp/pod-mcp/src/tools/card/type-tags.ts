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

import card, { type Card, type MasterTag, type Tag } from '@hcengineering/card'
import core, {
  ClassifierKind,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'
import { CardTypeError, findActiveCardType, findActiveModelClass, requireCardTypeEditor } from './type-access'

const CREATE_TAG_TOOL = 'card_type_create_tag'

interface CreateTagInput {
  workspace: string
  parentId: string
  name: string
  description?: string
}

interface SetTagParentInput {
  workspace: string
  tagId: string
  parentId: string
}

async function createTag (client: TxOperations, args: CreateTagInput): Promise<Record<string, unknown>> {
  const parent = await findActiveModelClass(client, args.parentId)
  if (parent === undefined || (parent._class !== card.class.MasterTag && parent._class !== card.class.Tag)) {
    throw new CardTypeError('invalid_tag_parent', 'Use an active card type or tag ID from card_master_tag_details.')
  }

  const name = args.name.trim()
  if (name === '') throw new CardTypeError('tag_name_required', 'Provide a tag name.')
  const label = getEmbeddedLabel(name)
  const data: Data<Tag> = {
    extends: parent._id,
    label,
    description: args.description?.trim() || undefined,
    kind: ClassifierKind.MIXIN,
    icon: card.icon.Tag
  }
  const sameTag: DocumentQuery<Tag> = {
    space: core.space.Model,
    extends: parent._id,
    label: { $in: [label, name as IntlString] },
    removed: { $ne: true }
  }
  const current = await client.findOne(card.class.Tag, sameTag)
  if (current !== undefined) return { id: current._id, name, parentId: parent._id, created: false }

  // Use the normal model transaction so the platform assigns the tag's rank.
  const batch = client.apply(parent._id)
  batch.match(parent._class, { _id: parent._id, space: core.space.Model, removed: { $ne: true } })
  batch.notMatch(card.class.Tag, sameTag)
  const id = await batch.createDoc(card.class.Tag, core.space.Model, data)
  if ((await batch.commit()).result) return { id, name, parentId: parent._id, created: true }

  const concurrent = await client.findOne(card.class.Tag, sameTag)
  if (concurrent !== undefined) {
    return { id: concurrent._id, name, parentId: parent._id, created: concurrent._id === id }
  }
  throw new CardTypeError('card_type_tag_changed', 'Reload the parent and check that it is active before retrying.')
}

function tagAncestors (
  type: MasterTag | Tag,
  tags: Map<Ref<Class<Doc>>, Tag>
): { path: Tag[], rootId: Ref<Class<Doc>> } {
  const path: Tag[] = []
  const visited = new Set<Ref<Class<Doc>>>()
  let id: Ref<Class<Doc>> | undefined = type._id
  while (id !== undefined) {
    const tag = tags.get(id)
    if (tag === undefined) return { path, rootId: id }
    if (visited.has(id) || tag.removed === true) break
    visited.add(id)
    path.push(tag)
    id = tag.extends
  }
  throw new CardTypeError('invalid_tag_parent', 'The tag must have an active, acyclic path to a card type.')
}

async function setTagParent (client: TxOperations, args: SetTagParentInput): Promise<Record<string, unknown>> {
  const [tag, parent, tags] = await Promise.all([
    findActiveCardType(client, args.tagId),
    findActiveCardType(client, args.parentId),
    client.findAll(card.class.Tag, { space: core.space.Model })
  ])
  if (tag._class !== card.class.Tag) {
    throw new CardTypeError('invalid_tag_id', 'Use a tag ID from card_master_tag_details.')
  }
  const byId = new Map<Ref<Class<Doc>>, Tag>(tags.map((tag) => [tag._id, tag]))
  const current = tagAncestors(tag, byId)
  const target = tagAncestors(parent, byId)
  if (current.path[0] === undefined || (parent._class === card.class.Tag && target.path[0] === undefined)) {
    throw new CardTypeError('card_type_tag_changed', 'Reload the tag hierarchy before retrying.')
  }
  if (current.rootId !== target.rootId || target.path.some(({ _id }) => _id === tag._id)) {
    throw new CardTypeError(
      'invalid_tag_parent',
      'Choose a parent under the same card type, outside the tag and its descendants.'
    )
  }
  const root = await findActiveModelClass(client, current.rootId)
  if (root?._class !== card.class.MasterTag) {
    throw new CardTypeError('invalid_tag_parent', 'The tag must belong to an active card type.')
  }
  const result = { id: tag._id, parentId: parent._id }
  if (current.path[0].extends === parent._id) return result

  const children = new Map<Ref<Class<Doc>>, Tag[]>()
  for (const candidate of tags) {
    if (candidate.extends === undefined) continue
    const siblings = children.get(candidate.extends) ?? []
    siblings.push(candidate)
    children.set(candidate.extends, siblings)
  }
  const subtree = [current.path[0]]
  for (const node of subtree) {
    for (const child of children.get(node._id) ?? []) subtree.push(child)
  }
  const ids = subtree.map(({ _id }) => _id)
  const assignments: Array<DocumentQuery<Card>> = ids.map((id) => ({ [id]: { $exists: true } }))
  const assignedCards = await Promise.all(
    assignments.map(async (query) => await client.findOne(card.class.Card, query))
  )
  if (assignedCards.some((card) => card !== undefined)) {
    throw new CardTypeError('card_type_tag_in_use', 'A tag or descendant assigned to cards cannot be moved.')
  }

  const batch = client.apply(root._id)
  batch.match(card.class.MasterTag, { _id: root._id, space: core.space.Model, removed: { $ne: true } })
  const checked = new Map([...subtree, ...current.path, ...target.path].map((node) => [node._id, node]))
  for (const node of checked.values()) {
    batch.match(card.class.Tag, {
      _id: node._id,
      space: core.space.Model,
      extends: node.extends,
      removed: node.removed === true ? true : { $ne: true }
    })
  }
  batch.notMatch(card.class.Tag, { space: core.space.Model, extends: { $in: ids }, _id: { $nin: ids } })
  for (const query of assignments) batch.notMatch(card.class.Card, query)
  await batch.updateDoc(card.class.Tag, core.space.Model, current.path[0]._id, { extends: parent._id })
  if (!(await batch.commit()).result) {
    throw new CardTypeError(
      'card_type_tag_changed',
      'The hierarchy or tag assignments changed. Reload before retrying.'
    )
  }
  return result
}

/** Registers creation and reparenting of card tag mixins in the workspace model. */
export function registerCardTypeTagTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  async function execute<T extends { workspace: string }> (
    args: T,
    operation: (client: TxOperations, args: T) => Promise<Record<string, unknown>>
  ): Promise<CallToolResult> {
    const { workspace } = args
    try {
      const { client, role } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
      requireCardTypeEditor(role)
      return jsonStructuredText({ workspace, ...(await operation(client, args)) })
    } catch (err) {
      const error =
        err instanceof CardTypeError
          ? { code: err.code, message: err.message }
          : { code: 'card_type_tag_failed', message: 'Reload the card type details before retrying.' }
      return jsonText({ workspace, error }, true)
    }
  }

  const workspace = { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` }
  const parentId = { type: 'string', minLength: 1, description: 'The parent card type or tag ID.' }
  server.registerTool(
    CREATE_TAG_TOOL,
    {
      title: 'Create card type tag',
      description:
        'Create a tag under an existing card type or tag as a workspace maintainer or owner. ' +
        'Use the parent ID from card_master_tag_details. The tag name is its display label. ' +
        'An existing active tag with that name under the same parent is returned on repeat requests.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<CreateTagInput>({
        type: 'object',
        properties: {
          workspace,
          parentId,
          name: { type: 'string', pattern: '\\S', description: 'The displayed tag name.' },
          description: { type: 'string', description: 'Optional explanation of the tag.' }
        },
        required: ['workspace', 'parentId', 'name'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          id: { type: 'string' },
          name: { type: 'string' },
          parentId: { type: 'string' },
          created: { type: 'boolean' }
        },
        required: ['workspace', 'id', 'name', 'parentId', 'created']
      })
    },
    async (args) => await execute(args, createTag)
  )
  server.registerTool(
    'card_type_set_tag_parent',
    {
      title: 'Change a tag parent',
      description:
        'Move a tag under another tag or directly under its own card type. Use IDs from card_master_tag_details. ' +
        'The tag and all its descendants must be unused on cards.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<SetTagParentInput>({
        type: 'object',
        properties: {
          workspace,
          tagId: { type: 'string', minLength: 1, description: 'ID of the tag to move.' },
          parentId
        },
        required: ['workspace', 'tagId', 'parentId'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { workspace: { type: 'string' }, id: { type: 'string' }, parentId: { type: 'string' } },
        required: ['workspace', 'id', 'parentId']
      })
    },
    async (args) => await execute(args, setTagParent)
  )
}
