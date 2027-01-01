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

import card, { type Card } from '@hcengineering/card'
import { type CollaboratorClient } from '@hcengineering/collaborator-client'
import core, {
  type AttachedData,
  type AttachedDoc,
  type Class,
  type Data,
  type Doc,
  generateId,
  getObjectValue,
  type Hierarchy,
  makeCollabId,
  makeDocCollabId,
  type MarkupBlobRef,
  type Ref,
  type Relation,
  SortingOrder,
  type TxOperations
} from '@hcengineering/core'
import platform, { errorToStatus } from '@hcengineering/platform'
import { makeRank } from '@hcengineering/rank'
import { fromJsonSchema, type CallToolResult, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { meWorkspacesToolId } from '../me/tool-ids'

export const LIST_CARD_VERSIONS_TOOL = 'card_list_versions'
export const CREATE_CARD_VERSION_TOOL = 'card_create_version'
export const MAKE_CARD_VERSION_EFFECTIVE_TOOL = 'card_make_effective'

const attachmentClass = 'attachment:class:Attachment' as Ref<Class<AttachmentDoc>>

type AttachmentDoc = AttachedDoc & Record<string, unknown>

interface MarkupNode {
  type?: string
  text?: string
  content?: MarkupNode[]
}

const emptyMarkupNodes = new Set(['hardBreak'])
const nonEmptyMarkupNodes = new Set([
  'horizontalRule',
  'image',
  'file',
  'embed',
  'drawingBoard',
  'reference',
  'emoji',
  'subLink',
  'table'
])

function isEmptyMarkupNode (node: MarkupNode): boolean {
  if (node.type !== undefined && emptyMarkupNodes.has(node.type)) return true
  if (node.type !== undefined && nonEmptyMarkupNodes.has(node.type)) return false
  if (node.text !== undefined && node.text.trim().length > 0) return false
  return (node.content ?? []).every(isEmptyMarkupNode)
}

function isEmptyMarkup (markup: string | null | undefined): boolean {
  if (markup === undefined || markup === null || markup === '') return true
  if (!markup.startsWith('{')) return markup.trim().length === 0
  try {
    return isEmptyMarkupNode(JSON.parse(markup) as MarkupNode)
  } catch {
    return true
  }
}

class CardVersionError extends Error {
  constructor (
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'CardVersionError'
  }
}

interface CardVersionInput {
  workspace: string
  cardId: string
}

interface CardVersionRow {
  id: string
  version: number
  isLatest: boolean
  isEffective: boolean
  readonly: boolean
  createdOn?: number
  createdBy?: string
}

const systemFields = new Set([
  '_id',
  '_class',
  'id',
  'space',
  'createdOn',
  'modifiedOn',
  'modifiedBy',
  'createdBy',
  'rank',
  'baseId',
  'version',
  'isLatest',
  'isEffective',
  'versionCreationDisabled',
  'readonly',
  'docCreatedBy'
])

function isForbidden (error: unknown): boolean {
  return errorToStatus(error).code === platform.status.Forbidden
}

function isVersioningError (error: unknown, code: string): boolean {
  if (typeof error !== 'object' || error === null) return false
  if (!('name' in error) || error.name !== 'VersioningError') return false
  return 'code' in error && error.code === code
}

function versionErrorResult (
  workspace: string,
  error: unknown,
  fallbackCode: string,
  fallbackMessage: string
): CallToolResult {
  if (error instanceof CardVersionError) {
    return jsonText({ workspace, error: { code: error.code, message: error.message } }, true)
  }
  if (isForbidden(error)) {
    return jsonText(
      {
        workspace,
        error: { code: 'permission_denied', message: 'You do not have permission to change this card version.' }
      },
      true
    )
  }
  return jsonText({ workspace, error: { code: fallbackCode, message: fallbackMessage } }, true)
}

async function loadSeriesVersions (client: TxOperations, doc: Card): Promise<Card[]> {
  const seriesId = (doc.baseId ?? doc._id) as Ref<Card>
  const versions = await client.findAll(
    card.class.Card,
    { baseId: seriesId },
    { sort: { version: SortingOrder.Descending } }
  )
  if (doc.baseId === undefined && !versions.some((version) => version._id === doc._id)) {
    return [doc, ...versions]
  }
  return [...versions]
}

async function listVersions (client: TxOperations, cardId: string): Promise<CardVersionRow[]> {
  const doc = await client.findOne(card.class.Card, { _id: cardId as Ref<Card> })
  if (doc === undefined) {
    throw new CardVersionError('card_not_found', `Card not found: ${cardId}`)
  }

  const versions = await loadSeriesVersions(client, doc)
  return versions
    .sort((left, right) => (right.version ?? 1) - (left.version ?? 1))
    .map((version) => ({
      id: version._id,
      version: version.version ?? 1,
      isLatest: version.isLatest === true,
      isEffective: version.isEffective === true,
      readonly: version.readonly === true,
      ...(version.createdOn !== undefined ? { createdOn: version.createdOn } : {}),
      ...(version.createdBy !== undefined ? { createdBy: version.createdBy } : {})
    }))
}

async function createVersion (
  client: TxOperations,
  hierarchy: Hierarchy,
  collaborator: CollaboratorClient | undefined,
  cardId: string
): Promise<{ id: Ref<Card> }> {
  const origin = await client.findOne(card.class.Card, { _id: cardId as Ref<Card> })
  if (origin === undefined) {
    throw new CardVersionError('card_not_found', `Card not found: ${cardId}`)
  }

  const versioning = hierarchy.classHierarchyMixin(origin._class, core.mixin.VersionableClass)
  if (versioning?.enabled !== true) {
    throw new CardVersionError('versioning_disabled', 'Versioning is not enabled for this card type.')
  }
  if (origin.isLatest !== true) {
    throw new CardVersionError(
      'not_latest_version',
      'Only the exact latest version can be used to create a new version. Reload card_list_versions and select the latest version.'
    )
  }
  if (versioning.creationManagedByProcess === true) {
    throw new CardVersionError(
      'version_creation_managed_by_process',
      'Version creation is managed by a process. Inspect process_card_actions for available user actions.'
    )
  }
  if (origin.versionCreationDisabled === true) {
    throw new CardVersionError('version_creation_disabled', 'New version creation is currently disabled for this card.')
  }

  const base = hierarchy.getBaseClass(origin._class)
  const targetId = generateId<Card>()
  const props: Partial<Data<Card>> = {
    baseId: origin.baseId ?? origin._id,
    docCreatedBy: origin.docCreatedBy ?? origin.createdBy ?? origin.modifiedBy,
    isEffective: false,
    versionCreationDisabled: false,
    readonly: false,
    rank: makeRank(origin.rank, undefined)
  }

  for (const [key, attribute] of hierarchy.getAllAttributes(base, core.class.Doc)) {
    if (versioning.excludedProperties?.includes(key) === true || systemFields.has(key)) continue
    if (attribute.type._class === core.class.Collection) {
      Object.assign(props, { [key]: 0 })
    } else if (attribute.type._class !== core.class.TypeCollaborativeDoc) {
      Object.assign(props, { [key]: getObjectValue(key, origin) })
    }
  }

  if (versioning.excludedProperties?.includes('content') !== true) {
    props.content = '' as MarkupBlobRef
    if (collaborator !== undefined && origin.content !== undefined && origin.content !== '') {
      const markup = await collaborator.getMarkup(makeDocCollabId(origin, 'content'), origin.content)
      if (!isEmptyMarkup(markup)) {
        props.content = await collaborator.createMarkup(makeCollabId(base, targetId, 'content'), markup)
      }
    }
  }

  const [relationsA, relationsB, attachments] = await Promise.all([
    client.findAll(core.class.Relation, { docA: origin._id }),
    client.findAll(core.class.Relation, { docB: origin._id }),
    versioning.excludedProperties?.includes('attachments') === true
      ? Promise.resolve([] as AttachmentDoc[])
      : client.findAll(attachmentClass, { attachedTo: origin._id })
  ])

  const batch = client.apply(`Version_card_${origin._id}`)
  const data = props as Data<Card>
  await batch.createDoc(base, origin.space, data, targetId)

  for (const mixin of hierarchy.findAllMixins(origin)) {
    if (versioning.excludeMixins?.includes(mixin) === true) continue
    const mixinData: Partial<Data<Doc>> = {}
    const mixedOrigin = hierarchy.as(origin, mixin)
    for (const [key] of hierarchy.getOwnAttributes(mixin)) {
      Object.assign(mixinData, { [key]: getObjectValue(key, mixedOrigin) })
    }
    await batch.createMixin(targetId, base, origin.space, mixin, mixinData)
  }

  for (const relation of relationsA) {
    if (versioning.excludedRelations?.includes(`${relation.association}_b`) === true) continue
    const { _id, _class, space, modifiedBy, modifiedOn, createdBy, createdOn, ...relProps } = relation
    await batch.createDoc<Relation>(relation.association, core.space.Workspace, {
      ...relProps,
      docA: targetId,
      docB: relation.docB,
      association: relation.association
    })
  }

  for (const relation of relationsB) {
    if (versioning.excludedRelations?.includes(`${relation.association}_a`) === true) continue
    const { _id, _class, space, modifiedBy, modifiedOn, createdBy, createdOn, ...relProps } = relation
    await batch.createDoc<Relation>(relation.association, core.space.Workspace, {
      ...relProps,
      docA: relation.docA,
      docB: targetId,
      association: relation.association
    })
  }

  for (const item of attachments) {
    const {
      _id,
      _class,
      space,
      modifiedBy,
      modifiedOn,
      createdBy,
      createdOn,
      attachedTo,
      attachedToClass,
      collection,
      ...attachmentData
    } = item
    const attachmentAttrs = attachmentData as AttachedData<AttachmentDoc>
    await batch.addCollection<Card, AttachmentDoc>(
      attachmentClass,
      origin.space,
      targetId,
      base,
      'attachments',
      attachmentAttrs,
      generateId<AttachmentDoc>()
    )
  }

  try {
    const result = await batch.commit()
    if (!result.result) {
      throw new CardVersionError(
        'version_create_failed',
        'Version creation was rejected or did not complete. Call card_list_versions before retrying.'
      )
    }
  } catch (error) {
    if (error instanceof CardVersionError) throw error
    if (isForbidden(error)) {
      throw new CardVersionError('permission_denied', 'You do not have permission to create a card version.')
    }
    if (
      isVersioningError(error, 'version_creation_disabled') ||
      (error instanceof Error && error.message.includes('New version creation is currently disabled'))
    ) {
      throw new CardVersionError(
        'version_creation_disabled',
        'New version creation is currently disabled for this card.'
      )
    }
    throw error
  }

  return { id: targetId }
}

async function makeEffective (
  client: TxOperations,
  hierarchy: Hierarchy,
  cardId: string
): Promise<{ id: Ref<Card>, changed: boolean }> {
  const target = await client.findOne(card.class.Card, { _id: cardId as Ref<Card> })
  if (target === undefined) {
    throw new CardVersionError('card_not_found', `Card not found: ${cardId}`)
  }

  const versioning = hierarchy.classHierarchyMixin(target._class, core.mixin.VersionableClass)
  if (versioning?.enabled !== true) {
    throw new CardVersionError('versioning_disabled', 'Versioning is not enabled for this card type.')
  }
  if (versioning.effectiveManagedByProcess === true) {
    throw new CardVersionError(
      'version_effective_managed_by_process',
      'Making a version effective is managed by a process. Inspect process_card_actions for available user actions.'
    )
  }
  if (target.isEffective === true) {
    return { id: target._id, changed: false }
  }

  const seriesId = (target.baseId ?? target._id) as Ref<Card>
  const effectiveVersions = await client.findAll(card.class.Card, { baseId: seriesId, isEffective: true })
  const latestEffective = effectiveVersions
    .filter((version) => version.isEffective === true)
    .reduce((latest, version) => Math.max(latest, version.version ?? 1), 0)
  const targetVersion = target.version ?? 1
  if (latestEffective >= targetVersion) {
    throw new CardVersionError(
      'effective_version_not_newer',
      `Version ${targetVersion} must be newer than the effective version ${latestEffective}.`
    )
  }

  try {
    await client.updateDoc(target._class, target.space, target._id, { isEffective: true })
  } catch (error) {
    if (isForbidden(error)) {
      throw new CardVersionError('permission_denied', 'You do not have permission to make this version effective.')
    }
    if (
      isVersioningError(error, 'effective_version_not_newer') ||
      (error instanceof Error && error.message.includes('newer than the current effective version'))
    ) {
      throw new CardVersionError(
        'effective_version_not_newer',
        'Only a version newer than the current effective version can be made effective.'
      )
    }
    throw error
  }

  return { id: target._id, changed: true }
}

export function registerCardVersionTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  const workspaceProperty = {
    type: 'string',
    minLength: 1,
    description: `Exact workspace ID from ${meWorkspacesToolId}.`
  }
  const cardIdProperty = {
    type: 'string',
    minLength: 1,
    description: 'Exact visible card version identifier from card_search or card_get.'
  }

  server.registerTool(
    LIST_CARD_VERSIONS_TOOL,
    {
      title: 'List card versions',
      description:
        'List every visible version in a card series newest first with version, latest, effective, readonly and creation metadata. Content and attributes are omitted.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: fromJsonSchema<CardVersionInput>({
        type: 'object',
        properties: { workspace: workspaceProperty, cardId: cardIdProperty },
        required: ['workspace', 'cardId'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          versions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                version: { type: 'number' },
                isLatest: { type: 'boolean' },
                isEffective: { type: 'boolean' },
                readonly: { type: 'boolean' },
                createdOn: { type: 'number' },
                createdBy: { type: 'string' }
              },
              required: ['id', 'version', 'isLatest', 'isEffective', 'readonly']
            }
          }
        },
        required: ['workspace', 'versions']
      })
    },
    async ({ workspace, cardId }) => {
      try {
        const { client } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId)
        return jsonStructuredText({ workspace, versions: await listVersions(client, cardId) })
      } catch (error) {
        return versionErrorResult(
          workspace,
          error,
          'card_list_versions_failed',
          'Could not list card versions. Verify workspace access and reload the card.'
        )
      }
    }
  )

  server.registerTool(
    CREATE_CARD_VERSION_TOOL,
    {
      title: 'Create card version',
      description:
        'Create a new version from the exact latest visible card version using the card type copy settings. Returns the new card ID; edit that returned ID with card_update or collab_apply.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: fromJsonSchema<CardVersionInput>({
        type: 'object',
        properties: { workspace: workspaceProperty, cardId: cardIdProperty },
        required: ['workspace', 'cardId'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: { workspace: { type: 'string' }, id: { type: 'string' } },
        required: ['workspace', 'id']
      })
    },
    async ({ workspace, cardId }) => {
      try {
        const { client, collaborator } = await manager.getConnection(
          auth.extra.accountToken,
          workspace,
          auth.extra.workspaceId,
          true
        )
        const result = await createVersion(client, client.getHierarchy(), collaborator, cardId)
        return jsonStructuredText({ workspace, ...result })
      } catch (error) {
        return versionErrorResult(
          workspace,
          error,
          'version_create_failed',
          'Version creation failed or its outcome is uncertain. Call card_list_versions before retrying.'
        )
      }
    }
  )

  server.registerTool(
    MAKE_CARD_VERSION_EFFECTIVE_TOOL,
    {
      title: 'Make card version effective',
      description:
        'Make the exact selected card version effective. The target must be newer than any existing effective version; readonly intermediate versions are eligible and an already effective target needs no write.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: fromJsonSchema<CardVersionInput>({
        type: 'object',
        properties: { workspace: workspaceProperty, cardId: cardIdProperty },
        required: ['workspace', 'cardId'],
        additionalProperties: false
      }),
      outputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          id: { type: 'string' },
          changed: { type: 'boolean' }
        },
        required: ['workspace', 'id', 'changed']
      })
    },
    async ({ workspace, cardId }) => {
      try {
        const { client } = await manager.getConnection(auth.extra.accountToken, workspace, auth.extra.workspaceId, true)
        const result = await makeEffective(client, client.getHierarchy(), cardId)
        return jsonStructuredText({ workspace, ...result })
      } catch (error) {
        return versionErrorResult(
          workspace,
          error,
          'version_make_effective_failed',
          'Could not make this version effective. Reload the card and its versions before retrying.'
        )
      }
    }
  )
}
