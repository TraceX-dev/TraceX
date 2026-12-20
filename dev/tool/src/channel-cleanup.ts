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

import { createHash } from 'crypto'
import activity from '@hcengineering/activity'
import attachment from '@hcengineering/attachment'
import chunter, { type Channel } from '@hcengineering/chunter'
import core, {
  DOMAIN_MODEL,
  DOMAIN_MODEL_TX,
  DOMAIN_TRANSIENT,
  DOMAIN_TX,
  type AnyAttribute,
  type ArrOf,
  type AttachedDoc,
  type Class,
  type Doc,
  type DocumentQuery,
  type Domain,
  type FindOptions,
  type Hierarchy,
  type Ref,
  type RefTo,
  type Space,
  type TxOperations,
  type WorkspaceUuid
} from '@hcengineering/core'
import serverCore from '@hcengineering/server-core'

/** Classes of the notification plugin, which the tool does not depend on directly. */
const DOC_NOTIFY_CONTEXT = 'notification:class:DocNotifyContext' as Ref<Class<Doc>>
const INBOX_NOTIFICATION = 'notification:class:InboxNotification' as Ref<Class<Doc>>
const ACTIVITY_INBOX_NOTIFICATION = 'notification:class:ActivityInboxNotification' as Ref<Class<Doc>>

/** Default channels every workspace relies on. */
const PROTECTED_CHANNELS = new Set<string>(['chunter:space:General', 'chunter:space:Random'])

/** The REST client sends queries in the URL: 100 IDs keep it near 3 KB, well under header size limits. */
const CHUNK_SIZE = 100
const DEFAULT_BATCH_SIZE = 200
const SKIPPED_DOMAINS = new Set<Domain>([DOMAIN_MODEL, DOMAIN_MODEL_TX, DOMAIN_TRANSIENT, DOMAIN_TX])
/** A document stored in a removed channel, or attached to a removed document, is removed with it. */
const OWNING_FIELDS = new Set(['space', 'attachedTo'])
/** Archived channels are the usual target, and their content is hidden from queries by default. */
function findOptions<T extends Doc> (): FindOptions<T> {
  return { showArchived: true }
}

/**
 * Records that only make sense together with the data they point at. Several of these fields are not
 * declared as typed attributes, so the generic reference scan below would not find them.
 */
const DEPENDENT_QUERIES: Array<{ _class: Ref<Class<Doc>>, field: string, reason: string }> = [
  { _class: DOC_NOTIFY_CONTEXT, field: 'objectId', reason: 'notification context of removed data' },
  { _class: DOC_NOTIFY_CONTEXT, field: 'objectSpace', reason: 'notification context in a removed channel' },
  { _class: INBOX_NOTIFICATION, field: 'docNotifyContext', reason: 'inbox notification of a removed context' },
  { _class: INBOX_NOTIFICATION, field: 'objectId', reason: 'inbox notification about removed data' },
  { _class: ACTIVITY_INBOX_NOTIFICATION, field: 'attachedTo', reason: 'inbox notification about a removed message' },
  { _class: activity.class.ActivityReference, field: 'srcDocId', reason: 'mention copied from removed data' },
  { _class: activity.class.ActivityReference, field: 'attachedDocId', reason: 'mention copied from removed data' },
  { _class: activity.class.DocUpdateMessage, field: 'objectId', reason: 'activity about removed data' }
]

/**
 * Server-side deletion participants whose collected documents the plan already includes. CommentRemove collects
 * the ActivityReference records with attachedDocId equal to the removed message, a subset of DEPENDENT_QUERIES.
 */
const COVERED_DELETION_PARTICIPANTS = new Set<string>([chunter.class.ChatMessage])

type ReadClient = Pick<TxOperations, 'findAll' | 'getHierarchy'>

export interface ChannelCleanupSelection {
  ids: string[]
  names: string[]
  /**
   * Allow the default General and Random channels when they are selected by ID. Present only when true, so plans
   * made without the option keep their digest.
   */
  allowDefaultChannels?: true
}

export interface ChannelCleanupChannel {
  id: Ref<Channel>
  name: string
  archived: boolean
  private: boolean
  members: number
}

/** A planned removal. Only identities are kept: the plan must not become a copy of erased content. */
export interface ChannelCleanupRemoval {
  id: Ref<Doc>
  _class: Ref<Class<Doc>>
  space: Ref<Space>
  modifiedOn: number
  /** Removals run from the deepest level up, so a parent never cascades onto a child of the same batch. */
  depth: number
  parent?: Ref<Doc>
  reason: string
}

export interface ChannelCleanupPlan {
  formatVersion: 1
  kind: 'channel-cleanup'
  workspaceUuid: WorkspaceUuid
  generatedAt: string
  selection: ChannelCleanupSelection
  channels: ChannelCleanupChannel[]
  summary: Record<string, number>
  /** Storage files whose deletion is requested by the normal attachment triggers. */
  attachmentFiles: string[]
  issues: string[]
  removals: ChannelCleanupRemoval[]
  digest: string
}

export interface ChannelCleanupPlanReference {
  workspaceUuid: WorkspaceUuid
  selection: ChannelCleanupSelection
  removals: Array<{ id: Ref<Doc>, _class: Ref<Class<Doc>> }>
  digest: string
}

export interface ApplyChannelCleanupOptions {
  maintenanceConfirmed: boolean
  /** Continue a run that stopped after some batches were committed. */
  resume?: boolean
  batchSize?: number
}

export interface ChannelCleanupResult {
  alreadyApplied: boolean
  /** Records removed by the tool's own transactions. */
  removed: number
  /** Planned records already removed by server triggers when a related record was removed. */
  removedByServer: number
  batches: number
}

interface Entry {
  document: Doc
  reason: string
  owner?: Ref<Doc>
}

interface ReferenceField {
  _class: Ref<Class<Doc>>
  field: string
  target: Ref<Class<Doc>>
}

function canonical (value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)])
    )
  }
  return value
}

function hash (value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}

function stringField (document: Doc, key: string): string | undefined {
  const value: unknown = Reflect.get(document, key)
  return typeof value === 'string' ? value : undefined
}

function chunks<T> (values: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size))
  return result
}

function splitList (value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    )
  ].sort()
}

export function parseChannelCleanupSelection (
  ids?: string,
  names?: string,
  allowDefaultChannels = false
): ChannelCleanupSelection {
  const selection: ChannelCleanupSelection = { ids: splitList(ids), names: splitList(names) }
  if (selection.ids.length === 0 && selection.names.length === 0) {
    throw new Error('Select channels explicitly with --ids or --names')
  }
  if (allowDefaultChannels) {
    if (!selection.ids.some((id) => PROTECTED_CHANNELS.has(id))) {
      throw new Error('--allow-default-channels requires a default channel selected explicitly with --ids')
    }
    selection.allowDefaultChannels = true
  }
  return selection
}

async function resolveChannels (
  client: ReadClient,
  selection: ChannelCleanupSelection,
  issues: string[]
): Promise<Channel[]> {
  const found = new Map<string, Channel>()
  if (selection.ids.length > 0) {
    const byId = await client.findAll(
      chunter.class.Channel,
      { _id: { $in: selection.ids as Array<Ref<Channel>> } },
      findOptions()
    )
    for (const id of selection.ids) {
      const channel = byId.find((entry) => entry._id === id)
      if (channel === undefined) issues.push(`Channel ${id} was not found`)
      else found.set(channel._id, channel)
    }
  }
  if (selection.names.length > 0) {
    const byName = await client.findAll(chunter.class.Channel, { name: { $in: selection.names } }, findOptions())
    for (const name of selection.names) {
      const matches = byName.filter((entry) => entry.name === name)
      if (matches.length === 0) issues.push(`Channel named "${name}" was not found`)
      else if (matches.length > 1) {
        issues.push(
          `Channel name "${name}" is ambiguous (${matches.map((entry) => entry._id).join(', ')}); select it with --ids`
        )
      } else found.set(matches[0]._id, matches[0])
    }
  }
  const channels = [...found.values()].sort((a, b) => a._id.localeCompare(b._id))
  for (const channel of channels) {
    if (channel._class !== chunter.class.Channel) {
      issues.push(`${channel._id} is a ${channel._class}, not a channel`)
    }
    // A default channel found by name is still refused: removing one must be explicit, by ID.
    if (
      PROTECTED_CHANNELS.has(channel._id) &&
      !(selection.allowDefaultChannels === true && selection.ids.includes(channel._id))
    ) {
      issues.push(
        `${channel._id} is a default workspace channel; select it with --ids and --allow-default-channels to remove it`
      )
    }
    if (Reflect.get(channel, '__migratedToCard') !== undefined) {
      issues.push(`Channel ${channel._id} was migrated to a card: its migrated messages are not covered by this tool`)
    }
  }
  return channels
}

/** The topmost class that shares the domain of `_class`; a query on it also returns its descendants. */
function domainRoot (hierarchy: Hierarchy, _class: Ref<Class<Doc>>, domain: Domain): Ref<Class<Doc>> {
  let current = _class
  while (true) {
    const parent = hierarchy.getClass(current).extends
    if (parent === undefined || hierarchy.findDomain(parent) !== domain) return current
    current = parent
  }
}

function referenceTarget (attribute: AnyAttribute): Ref<Class<Doc>> | undefined {
  const type = attribute.type._class === core.class.ArrOf ? (attribute.type as ArrOf<Ref<Doc>>).of : attribute.type
  if (type._class !== core.class.RefTo) return undefined
  return (type as RefTo<Doc>).to
}

/** Every typed reference field once, queried on the most general class that still declares it. */
function collectReferenceFields (hierarchy: Hierarchy): ReferenceField[] {
  const fields = new Map<string, ReferenceField>()
  const classes = hierarchy
    .getDescendants(core.class.Doc)
    .map((entry) => entry as Ref<Class<Doc>>)
    .sort((a, b) => a.localeCompare(b))
  for (const _class of classes) {
    if (hierarchy.isMixin(_class)) continue
    const domain = hierarchy.findDomain(_class)
    if (domain === undefined || SKIPPED_DOMAINS.has(domain)) continue
    const root = domainRoot(hierarchy, _class, domain)
    for (const [field, attribute] of hierarchy.getAllAttributes(_class)) {
      if (field === '_id') continue
      const target = referenceTarget(attribute)
      if (target === undefined) continue
      const declaring = attribute.attributeOf as Ref<Class<Doc>>
      const queryClass = hierarchy.isDerived(declaring, root) ? declaring : root
      const key = `${queryClass}:${field}`
      if (!fields.has(key)) fields.set(key, { _class: queryClass, field, target })
    }
  }
  return [...fields.values()]
}

function refersTo (hierarchy: Hierarchy, target: Ref<Class<Doc>>, document: Doc): boolean {
  return hierarchy.isMixin(target) ? hierarchy.hasMixin(document, target) : hierarchy.isDerived(document._class, target)
}

/**
 * Collect the selected channels with everything stored in them or depending on them, without writing.
 * Typed references from data that stays are reported as issues, never removed silently.
 */
export async function createChannelCleanupPlan (
  client: ReadClient,
  workspaceUuid: WorkspaceUuid,
  selection: ChannelCleanupSelection
): Promise<ChannelCleanupPlan> {
  return (await buildChannelCleanup(client, workspaceUuid, selection)).plan
}

async function buildChannelCleanup (
  client: ReadClient,
  workspaceUuid: WorkspaceUuid,
  selection: ChannelCleanupSelection
): Promise<{ plan: ChannelCleanupPlan, documents: Map<string, Doc> }> {
  const hierarchy = client.getHierarchy()
  const issues: string[] = []
  const retainedReferences = new Map<string, string>()
  const channels = await resolveChannels(client, selection, issues)
  const entries = new Map<string, Entry>()
  const files = new Set<string>()

  const add = (document: Doc, reason: string, owner?: Ref<Doc>): boolean => {
    if (entries.has(document._id)) return false
    entries.set(document._id, { document, reason, owner })
    if (hierarchy.isDerived(document._class, attachment.class.Attachment)) {
      const file = stringField(document, 'file')
      if (file !== undefined) files.add(file)
    }
    return true
  }
  const owningEntry = (document: Doc, field: string, ids: Set<string>): Ref<Doc> | undefined => {
    const value: unknown = Reflect.get(document, field)
    const values = Array.isArray(value) ? value : [value]
    return values.find((entry): entry is Ref<Doc> => typeof entry === 'string' && ids.has(entry))
  }

  for (const channel of channels) add(channel, 'selected channel')
  const referenceFields = collectReferenceFields(hierarchy)
  let frontier: Doc[] = [...channels]

  while (frontier.length > 0) {
    const frontierIds = new Set(frontier.map((entry) => entry._id as string))
    const next: Doc[] = []
    const enqueue = (document: Doc, reason: string, owner?: Ref<Doc>): void => {
      if (add(document, reason, owner)) {
        retainedReferences.delete(document._id)
        next.push(document)
      }
    }

    for (const ids of chunks([...frontierIds], CHUNK_SIZE)) {
      const known = new Set(ids)
      for (const dependent of DEPENDENT_QUERIES) {
        if (hierarchy.findClass(dependent._class) === undefined) continue
        const found = await client.findAll(dependent._class, { [dependent.field]: { $in: ids } }, findOptions())
        for (const document of found) {
          enqueue(document, dependent.reason, owningEntry(document, dependent.field, known))
        }
      }
    }

    const frontierFiles = frontier
      .filter((entry) => hierarchy.isDerived(entry._class, attachment.class.Attachment))
      .map((entry) => stringField(entry, 'file'))
      .filter((entry): entry is string => entry !== undefined)
    for (const ids of chunks(frontierFiles, CHUNK_SIZE)) {
      const drawings = await client.findAll(attachment.class.Drawing, { parent: { $in: ids as Array<Ref<Doc>> } })
      for (const drawing of drawings) {
        const owner = frontier.find((entry) => stringField(entry, 'file') === stringField(drawing, 'parent'))
        enqueue(drawing, 'drawing of a removed attachment', owner?._id)
      }
    }

    for (const reference of referenceFields) {
      const blobReference = reference.target === core.class.Blob && frontierFiles.length > 0
      const relevant = frontier.filter((entry) => refersTo(hierarchy, reference.target, entry))
      if (relevant.length === 0 && !blobReference) continue
      const ids = blobReference ? frontierFiles : relevant.map((entry) => entry._id as string)
      for (const chunk of chunks(ids, CHUNK_SIZE)) {
        const known = new Set(chunk)
        const found = await client.findAll(reference._class, { [reference.field]: { $in: chunk } }, findOptions())
        for (const document of found) {
          if (entries.has(document._id)) continue
          const owner = owningEntry(document, reference.field, known)
          if (OWNING_FIELDS.has(reference.field) && !blobReference) {
            enqueue(
              document,
              reference.field === 'space' ? 'stored in a removed channel' : 'attached to removed data',
              owner
            )
          } else if (!retainedReferences.has(document._id)) {
            retainedReferences.set(
              document._id,
              blobReference
                ? `Retained document ${document._id} (${document._class}) uses a removed attachment file through ${reference.field}`
                : `Retained document ${document._id} (${document._class}) references removed data through ${reference.field}`
            )
          }
        }
      }
    }
    frontier = next
  }

  const removals = resolveDepths(entries, issues)
  for (const removal of removals) {
    if (
      !COVERED_DELETION_PARTICIPANTS.has(removal._class) &&
      hierarchy.hasMixin(hierarchy.getClass(removal._class), serverCore.mixin.ObjectDDParticipant)
    ) {
      issues.push(`Custom deletion participant for ${removal._class}: its cascade needs explicit support`)
    }
  }
  for (const [id, issue] of retainedReferences) {
    if (!entries.has(id)) issues.push(issue)
  }

  const summary: Record<string, number> = {}
  for (const removal of removals) summary[removal._class] = (summary[removal._class] ?? 0) + 1
  const plan: ChannelCleanupPlan = {
    formatVersion: 1,
    kind: 'channel-cleanup',
    workspaceUuid,
    generatedAt: new Date().toISOString(),
    selection,
    channels: channels.map((channel) => ({
      id: channel._id,
      name: channel.name,
      archived: channel.archived,
      private: channel.private,
      members: (channel.members ?? []).length
    })),
    summary: Object.fromEntries(Object.entries(summary).sort(([a], [b]) => a.localeCompare(b))),
    attachmentFiles: [...files].sort(),
    issues: [...new Set(issues)].sort(),
    removals,
    digest: ''
  }
  plan.digest = hash({ ...plan, generatedAt: undefined, digest: undefined })
  const documents = new Map([...entries].map(([id, entry]) => [id, entry.document]))
  return { plan, documents }
}

/** The parent of a removal is the removed document it is attached to, its context or the record that pulled it in. */
function resolveDepths (entries: Map<string, Entry>, issues: string[]): ChannelCleanupRemoval[] {
  const parentOf = (entry: Entry): Ref<Doc> | undefined => {
    for (const field of ['attachedTo', 'docNotifyContext']) {
      const value = stringField(entry.document, field)
      if (value !== undefined && value !== entry.document._id && entries.has(value)) return value as Ref<Doc>
    }
    return entry.owner !== entry.document._id ? entry.owner : undefined
  }
  const depths = new Map<string, number>()
  const depthOf = (id: string, path: Set<string>): number => {
    const cached = depths.get(id)
    if (cached !== undefined) return cached
    const entry = entries.get(id)
    const parent = entry === undefined ? undefined : parentOf(entry)
    let depth = 0
    if (parent !== undefined) {
      if (path.has(parent)) {
        issues.push(`Ownership cycle involving ${id}`)
      } else {
        path.add(id)
        depth = depthOf(parent, path) + 1
        path.delete(id)
      }
    }
    depths.set(id, depth)
    return depth
  }
  const removals: ChannelCleanupRemoval[] = []
  for (const entry of entries.values()) {
    const document = entry.document
    const parent = parentOf(entry)
    removals.push({
      id: document._id,
      _class: document._class,
      space: document.space,
      modifiedOn: document.modifiedOn,
      depth: depthOf(document._id, new Set()),
      ...(parent !== undefined ? { parent } : {}),
      reason: entry.reason
    })
  }
  return removals.sort((a, b) => b.depth - a.depth || a.id.localeCompare(b.id))
}

function record (value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid cleanup plan')
  return value as Record<string, unknown>
}

function stringList (value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string' && !entry.includes(','))) {
    throw new Error('Invalid channel cleanup selection')
  }
  return value
}

/** Read only the plan identity; apply recomputes all operations instead of trusting file payloads. */
export function parseChannelCleanupPlan (value: unknown): ChannelCleanupPlanReference {
  const plan = record(value)
  const selection = record(plan.selection)
  if (
    plan.formatVersion !== 1 ||
    plan.kind !== 'channel-cleanup' ||
    typeof plan.workspaceUuid !== 'string' ||
    typeof plan.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(plan.digest) ||
    !Array.isArray(plan.removals) ||
    plan.removals.length === 0
  ) {
    throw new Error('Invalid channel cleanup plan identity')
  }
  const ids = stringList(selection.ids)
  const names = stringList(selection.names)
  return {
    workspaceUuid: plan.workspaceUuid as WorkspaceUuid,
    digest: plan.digest,
    selection: parseChannelCleanupSelection(ids.join(','), names.join(','), selection.allowDefaultChannels === true),
    removals: plan.removals.map((entry) => {
      const removal = record(entry)
      if (typeof removal.id !== 'string' || removal.id === '' || typeof removal._class !== 'string') {
        throw new Error('Invalid channel cleanup removal identity')
      }
      return { id: removal.id as Ref<Doc>, _class: removal._class as Ref<Class<Doc>> }
    })
  }
}

async function countPresent (
  client: ReadClient,
  removals: Array<{ id: Ref<Doc>, _class: Ref<Class<Doc>> }>
): Promise<Set<string>> {
  const present = new Set<string>()
  const byClass = new Map<Ref<Class<Doc>>, Array<Ref<Doc>>>()
  for (const removal of removals) byClass.set(removal._class, [...(byClass.get(removal._class) ?? []), removal.id])
  for (const [_class, ids] of byClass) {
    for (const chunk of chunks(ids, CHUNK_SIZE)) {
      const query: DocumentQuery<Doc> = { _id: { $in: chunk } }
      for (const document of await client.findAll(_class, query, findOptions())) present.add(document._id)
    }
  }
  return present
}

/**
 * Revalidate the plan against current data, then remove it through the transactor in batches, deepest level
 * first and the channels last, so normal triggers (notifications, attachment storage) still run.
 */
export async function applyChannelCleanupPlan (
  client: TxOperations,
  workspaceUuid: WorkspaceUuid,
  reference: ChannelCleanupPlanReference,
  options: ApplyChannelCleanupOptions
): Promise<ChannelCleanupResult> {
  if (reference.workspaceUuid !== workspaceUuid) throw new Error('Cleanup plan belongs to a different workspace')
  if (!options.maintenanceConfirmed) {
    throw new Error('Pause writes to the selected channels and pass --maintenance-confirmed before applying')
  }
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('Batch size must be a positive integer')

  const present = await countPresent(client, reference.removals)
  if (present.size === 0) return { alreadyApplied: true, removed: 0, removedByServer: 0, batches: 0 }
  const resume = options.resume === true
  if (present.size !== reference.removals.length && !resume) {
    throw new Error('Cleanup is partially applied; rerun with --resume to continue the same reviewed plan')
  }

  const { plan, documents } = await buildChannelCleanup(client, workspaceUuid, reference.selection)
  if (plan.issues.length > 0) throw new Error(`Cleanup is blocked: ${plan.issues.join('; ')}`)
  if (resume) {
    const approved = new Set(reference.removals.map((entry) => entry.id as string))
    const unexpected = plan.removals.filter((entry) => !approved.has(entry.id))
    if (unexpected.length > 0) {
      throw new Error(`${unexpected.length} records appeared since the reviewed dry-run; generate a new plan`)
    }
  } else if (plan.digest !== reference.digest) {
    throw new Error('Workspace data changed since dry-run; generate a new plan')
  }

  const hierarchy = client.getHierarchy()
  let removed = 0
  let removedByServer = 0
  let batches = 0
  const levels = [...new Set(plan.removals.map((entry) => entry.depth))].sort((a, b) => b - a)
  for (const level of levels) {
    const atLevel = plan.removals.filter((entry) => entry.depth === level)
    for (const planned of chunks(atLevel, batchSize)) {
      // Server triggers remove some planned records together with others (notification contexts of a removed
      // message, for example). They are approved by the plan, so skip them instead of failing the guard.
      const stillPresent = await countPresent(client, planned)
      const batch = planned.filter((entry) => stillPresent.has(entry.id))
      removedByServer += planned.length - batch.length
      if (batch.length === 0) continue
      const operations = client.apply('channel-cleanup')
      for (const entry of batch) {
        const document = documents.get(entry.id)
        if (document === undefined) throw new Error(`Cleanup target ${entry.id} is missing from the plan`)
        // Existence only: removing children updates counters, and so modifiedOn, of parents in later batches.
        operations.match(entry._class, { _id: entry.id })
        const attachedTo = stringField(document, 'attachedTo')
        const attachedToClass = stringField(document, 'attachedToClass')
        const collection = stringField(document, 'collection')
        if (
          hierarchy.isDerived(document._class, core.class.AttachedDoc) &&
          attachedTo !== undefined &&
          attachedToClass !== undefined &&
          collection !== undefined
        ) {
          await operations.removeCollection(
            document._class,
            document.space,
            document._id as Ref<AttachedDoc>,
            attachedTo as Ref<Doc>,
            attachedToClass as Ref<Class<Doc>>,
            collection
          )
        } else {
          await operations.removeDoc(document._class, document.space, document._id)
        }
      }
      if (!(await operations.commit()).result) {
        throw new Error(
          `Cleanup guards failed after ${removed} removals in ${batches} batches; rerun with --resume to continue`
        )
      }
      removed += batch.length
      batches++
    }
  }

  const remaining = await countPresent(client, plan.removals)
  if (remaining.size > 0) {
    throw new Error(`Cleanup verification failed: ${[...remaining].slice(0, 10).join(', ')} still exist`)
  }
  return { alreadyApplied: false, removed, removedByServer, batches }
}
