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
import attachment from '@hcengineering/attachment'
import activity from '@hcengineering/activity'
import core, {
  ClassifierKind,
  DOMAIN_MODEL,
  DOMAIN_MODEL_TX,
  DOMAIN_TRANSIENT,
  DOMAIN_TX,
  type ArrOf,
  type AttachedDoc,
  type Class,
  type Collection,
  type CustomSequence,
  type Doc,
  type Ref,
  type RefTo,
  type TxOperations,
  type WorkspaceUuid
} from '@hcengineering/core'
import documents, {
  type ChangeControl,
  type Document,
  type DocumentMeta,
  type DocumentTemplate,
  type HierarchyDocument
} from '@hcengineering/controlled-documents'
import serverCore from '@hcengineering/server-core'
import {
  analyzeDocumentCleanup,
  parseDocumentCleanupSelection,
  readDocumentCleanupSnapshot,
  type DocumentCleanupReport,
  type DocumentCleanupSelection
} from './document-cleanup'

const ORIGIN_CLASS = 'export:class:ExportOrigin' as Ref<Class<Doc>>

// The tool does not depend on the notification plugin.
const DOC_NOTIFY_CONTEXT = 'notification:class:DocNotifyContext' as Ref<Class<Doc>>
const INBOX_NOTIFICATION = 'notification:class:InboxNotification' as Ref<Class<Doc>>
const ACTIVITY_INBOX_NOTIFICATION = 'notification:class:ActivityInboxNotification' as Ref<Class<Doc>>
const REACTION_INBOX_NOTIFICATION = 'notification:class:ReactionInboxNotification' as Ref<Class<Doc>>
const MENTION_INBOX_NOTIFICATION = 'notification:class:MentionInboxNotification' as Ref<Class<Doc>>

export interface CleanupRemoval {
  document: Doc
  reason: string
  cascadeFrom?: string
}

export interface CleanupCounterReset {
  document: CustomSequence
  value: number
}

export interface CleanupTemplateReset {
  document: DocumentTemplate
  value: number
}

export interface DocumentCleanupPlan {
  formatVersion: 1
  workspaceUuid: WorkspaceUuid
  generatedAt: string
  selection: DocumentCleanupSelection
  report: DocumentCleanupReport
  removals: CleanupRemoval[]
  counterResets: CleanupCounterReset[]
  templateResets: CleanupTemplateReset[]
  attachmentFilesRemovedByTriggers: string[]
  snapshotHash: string
  digest: string
}

export interface CleanupPlanReference {
  workspaceUuid: WorkspaceUuid
  selection: DocumentCleanupSelection
  removals: Array<{ id: Ref<Doc>, _class: Ref<Class<Doc>> }>
  digest: string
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

/** Include persisted activity/notification ownership, even when normal cleanup uses asynchronous triggers. */
async function addOwnedDependencies (
  client: Pick<TxOperations, 'findAll' | 'getHierarchy'>,
  pending: Doc[],
  add: (document: Doc, reason: string) => void
): Promise<void> {
  const hierarchy = client.getHierarchy()
  const ids = pending.map((document) => document._id)
  const owned = async (_class: Ref<Class<Doc>>, field: string, targets: Ref<Doc>[]): Promise<void> => {
    if (targets.length === 0 || hierarchy.findClass(_class) === undefined) return
    for (let offset = 0; offset < targets.length; offset += 200) {
      const dependencies = await client.findAll(_class, { [field]: { $in: targets.slice(offset, offset + 200) } })
      for (const document of dependencies) add(document, `owned dependency through ${_class}.${field}`)
    }
  }
  await owned(core.class.Collaborator, 'attachedTo', ids)
  await owned(activity.class.ActivityMessage, 'attachedTo', ids)
  await owned(activity.class.ActivityReference, 'srcDocId', ids)
  await owned(activity.class.ActivityReference, 'attachedDocId', ids)
  await owned(activity.class.UserMentionInfo, 'attachedTo', ids)
  await owned(DOC_NOTIFY_CONTEXT, 'objectId', ids)
  await owned(INBOX_NOTIFICATION, 'objectId', ids)
  await owned(MENTION_INBOX_NOTIFICATION, 'mentionedIn', ids)
  const derivedIds = (_class: Ref<Class<Doc>>): Ref<Doc>[] =>
    hierarchy.findClass(_class) === undefined
      ? []
      : pending.filter((document) => hierarchy.isDerived(document._class, _class)).map((document) => document._id)
  await owned(INBOX_NOTIFICATION, 'docNotifyContext', derivedIds(DOC_NOTIFY_CONTEXT))
  const messages = derivedIds(activity.class.ActivityMessage)
  await owned(ACTIVITY_INBOX_NOTIFICATION, 'attachedTo', messages)
  await owned(REACTION_INBOX_NOTIFICATION, 'attachedTo', messages)
  await owned(REACTION_INBOX_NOTIFICATION, 'ref', derivedIds(activity.class.Reaction))
}

/** Build a reviewable snapshot of roots, collection cascades, metadata and affected counters. */
export async function createDocumentCleanupPlan (
  client: Pick<TxOperations, 'findAll' | 'getHierarchy'>,
  workspaceUuid: WorkspaceUuid,
  selection: DocumentCleanupSelection
): Promise<DocumentCleanupPlan> {
  const snapshot = await readDocumentCleanupSnapshot(client)
  const report = analyzeDocumentCleanup(snapshot, selection)
  const selectedIds = new Set(report.candidates.map((entry) => entry.id))
  const selected = snapshot.documents.filter((entry) => selectedIds.has(entry._id))
  const remaining = snapshot.documents.filter((entry) => !selectedIds.has(entry._id))
  const hierarchy = client.getHierarchy()
  const removals = new Map<string, CleanupRemoval>()
  const add = (document: Doc, reason: string, cascadeFrom?: string): void => {
    const previous = removals.get(document._id)
    if (previous !== undefined) {
      if (cascadeFrom !== undefined) previous.cascadeFrom = cascadeFrom
      return
    }
    const removal: CleanupRemoval = { document, reason, cascadeFrom }
    removals.set(document._id, removal)
  }
  for (const document of selected) add(document, 'explicitly selected document version')

  const metaIds = [
    ...new Set(selected.map((entry) => stringField(entry, 'attachedTo')).filter((id): id is string => id !== undefined))
  ].filter((id) => !remaining.some((entry) => stringField(entry, 'attachedTo') === id))
  if (metaIds.length > 0) {
    const [metas, projectMetas] = await Promise.all([
      client.findAll(documents.class.DocumentMeta, { _id: { $in: metaIds as Ref<DocumentMeta>[] } }),
      client.findAll(documents.class.ProjectMeta, { meta: { $in: metaIds as Ref<DocumentMeta>[] } })
    ])
    for (const document of metas) add(document, 'metadata with no retained document versions')
    for (const document of projectMetas) add(document, 'hierarchy metadata with no retained document versions')
  }
  if (selected.length > 0) {
    const links = await client.findAll(documents.class.ProjectDocument, {
      document: { $in: selected.map((entry) => entry._id as Ref<HierarchyDocument>) }
    })
    for (const document of links) add(document, 'hierarchy link to a selected document version')
    const changeControls = [
      ...new Set(
        selected.map((entry) => stringField(entry, 'changeControl')).filter((id): id is string => id !== undefined)
      )
    ].filter((id) => !remaining.some((entry) => stringField(entry, 'changeControl') === id))
    if (changeControls.length > 0) {
      const controls = await client.findAll(documents.class.ChangeControl, {
        _id: { $in: changeControls as Ref<ChangeControl>[] }
      })
      for (const document of controls) add(document, 'change control with no retained document versions')
    }
  }

  const expanded = new Set<string>()
  while (true) {
    const pending = [...removals.values()].filter((entry) => !expanded.has(entry.document._id))
    if (pending.length === 0) break
    await addOwnedDependencies(
      client,
      pending.map((entry) => entry.document),
      add
    )
    for (const next of pending) {
      const document = next.document
      expanded.add(document._id)
      const classDefinition = hierarchy.getClass(document._class)
      if (hierarchy.hasMixin(classDefinition, serverCore.mixin.ObjectDDParticipant)) {
        report.issues.push(`Custom deletion participant for ${document._class}: its cascade needs explicit support`)
      }
      const classes = [document._class]
      for (const key of Object.keys(document)) {
        const _class = key as Ref<Class<Doc>>
        if (hierarchy.findClass(_class)?.kind === ClassifierKind.MIXIN && hierarchy.hasMixin(document, _class)) {
          classes.push(_class)
        }
      }
      const collections = new Set<Ref<Class<Doc>>>()
      for (const _class of classes) {
        for (const attribute of hierarchy.getAllAttributes(_class).values()) {
          if (hierarchy.isDerived(attribute.type._class, core.class.Collection)) {
            collections.add((attribute.type as Collection<AttachedDoc>).of)
          }
        }
      }
      for (const _class of collections) {
        const children = await client.findAll(_class, { attachedTo: document._id })
        for (const child of children) add(child, `owned collection of ${document._id}`, document._id)
      }
      if (hierarchy.isDerived(document._class, attachment.class.Attachment)) {
        const file = stringField(document, 'file')
        if (file !== undefined) {
          const drawings = await client.findAll(attachment.class.Drawing, { parent: file as Ref<Doc> })
          for (const drawing of drawings) add(drawing, `drawing removed by attachment ${document._id}`, document._id)
        }
      }
    }
  }

  if (hierarchy.findClass(ORIGIN_CLASS) !== undefined && removals.size > 0) {
    const origins = await client.findAll(ORIGIN_CLASS, { targetId: { $in: [...removals.keys()] } })
    for (const origin of origins) add(origin, 'export origin pointing at a removed target')
  }
  for (const entry of removals.values()) {
    const seen = new Set<string>()
    let current: CleanupRemoval | undefined = entry
    while (current?.cascadeFrom !== undefined) {
      if (seen.has(current.document._id)) {
        report.issues.push(`Collection ownership cycle involving ${entry.document._id}`)
        break
      }
      seen.add(current.document._id)
      current = removals.get(current.cascadeFrom)
    }
  }

  // Retained typed references are blockers; history transactions and audit payloads are preserved.
  const deleted = [...removals.values()].map((entry) => entry.document)
  const deletedIds = deleted.map((entry) => entry._id)
  const attachmentFiles = [
    ...new Set(
      deleted
        .filter((entry) => hierarchy.isDerived(entry._class, attachment.class.Attachment))
        .map((entry) => stringField(entry, 'file'))
        .filter((id): id is string => id !== undefined)
    )
  ].sort()
  const classes = hierarchy
    .getDescendants(core.class.Doc)
    .map((entry) => entry as Ref<Class<Doc>>)
    .sort((a, b) => a.localeCompare(b))
  const queried = new Set<string>()
  for (const _class of classes) {
    const domain = hierarchy.findDomain(_class)
    if (domain === undefined || [DOMAIN_MODEL, DOMAIN_MODEL_TX, DOMAIN_TRANSIENT, DOMAIN_TX].includes(domain)) continue
    for (const [field, attribute] of hierarchy.getAllAttributes(_class)) {
      const type = attribute.type._class === core.class.ArrOf ? (attribute.type as ArrOf<Ref<Doc>>).of : attribute.type
      if (type._class !== core.class.RefTo) continue
      const target = (type as RefTo<Doc>).to
      const relevant = deleted.some((entry) =>
        hierarchy.isMixin(target) ? hierarchy.hasMixin(entry, target) : hierarchy.isDerived(entry._class, target)
      )
      const blobReference = target === core.class.Blob && attachmentFiles.length > 0
      if ((!relevant && !blobReference) || queried.has(`${_class}:${field}`)) continue
      queried.add(`${_class}:${field}`)
      const ids = blobReference ? [...deletedIds, ...attachmentFiles] : deletedIds
      for (let offset = 0; offset < ids.length; offset += 200) {
        const references = await client.findAll(_class, { [field]: { $in: ids.slice(offset, offset + 200) } })
        for (const reference of references) {
          if (!removals.has(reference._id)) {
            report.issues.push(
              `Retained document ${reference._id} (${reference._class}) references removed data through ${field}`
            )
          }
        }
      }
    }
  }

  const counterResets: CleanupCounterReset[] = []
  const templateResets: CleanupTemplateReset[] = []
  for (const numbering of report.numbering) {
    for (const id of numbering.counterIds) {
      const document = snapshot.counters.find((entry) => entry._id === id)
      if (document !== undefined && document.sequence !== numbering.proposedCounter) {
        counterResets.push({ document, value: numbering.proposedCounter })
      }
    }
    if (numbering.kind === 'document-sequence') {
      const template = snapshot.templates.find((entry) => entry._id === numbering.scope)
      if (template !== undefined && !selectedIds.has(template._id) && template.sequence !== numbering.proposedCounter) {
        templateResets.push({ document: template, value: numbering.proposedCounter })
      }
    }
  }
  report.issues = [...new Set(report.issues)].sort()
  const plan: DocumentCleanupPlan = {
    formatVersion: 1,
    workspaceUuid,
    generatedAt: new Date().toISOString(),
    selection,
    report,
    removals: [...removals.values()].sort((a, b) => a.document._id.localeCompare(b.document._id)),
    counterResets,
    templateResets,
    attachmentFilesRemovedByTriggers: attachmentFiles,
    snapshotHash: hash(snapshot),
    digest: ''
  }
  plan.digest = hash({ ...plan, generatedAt: undefined, digest: undefined })
  return plan
}

function record (value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid cleanup plan')
  return value as Record<string, unknown>
}

/** Read only the plan identity; apply recomputes all operations instead of trusting file payloads. */
export function parseDocumentCleanupPlan (value: unknown): CleanupPlanReference {
  const plan = record(value)
  const selection = record(plan.selection)
  if (
    plan.formatVersion !== 1 ||
    typeof plan.workspaceUuid !== 'string' ||
    typeof plan.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(plan.digest) ||
    !Array.isArray(plan.removals) ||
    plan.removals.length === 0 ||
    !Array.isArray(selection.codes) ||
    !Array.isArray(selection.ids) ||
    ![...selection.codes, ...selection.ids].every((entry) => typeof entry === 'string' && !entry.includes(','))
  ) {
    throw new Error('Invalid cleanup plan identity or selection')
  }
  const reference: CleanupPlanReference = {
    workspaceUuid: plan.workspaceUuid as WorkspaceUuid,
    digest: plan.digest,
    selection: parseDocumentCleanupSelection(
      selection.codes.length === 0 ? undefined : selection.codes.join(','),
      selection.ids.length === 0 ? undefined : selection.ids.join(',')
    ),
    removals: plan.removals.map((entry) => {
      const document = record(record(entry).document)
      if (typeof document._id !== 'string' || document._id === '' || typeof document._class !== 'string') {
        throw new Error('Invalid cleanup removal identity')
      }
      return { id: document._id as Ref<Doc>, _class: document._class as Ref<Class<Doc>> }
    })
  }
  return reference
}

export interface ApplyDocumentCleanupOptions {
  resetSequences: boolean
  maintenanceConfirmed: boolean
  /** Persist a complete pre-delete archive; rejection prevents submitting mutations. */
  beforeApply?: (plan: DocumentCleanupPlan) => Promise<void>
}

/** Revalidate the snapshot, then submit removals and optional counter resets through the transactor. */
export async function applyDocumentCleanupPlan (
  client: TxOperations,
  workspaceUuid: WorkspaceUuid,
  reference: CleanupPlanReference,
  options: ApplyDocumentCleanupOptions
): Promise<{ alreadyApplied: boolean, removed: number }> {
  if (reference.workspaceUuid !== workspaceUuid) throw new Error('Cleanup plan belongs to a different workspace')
  if (!options.maintenanceConfirmed) {
    throw new Error('Pause workspace writes and pass --maintenance-confirmed before applying')
  }
  let present = 0
  for (const entry of reference.removals) {
    present += (await client.findAll(entry._class, { _id: entry.id })).length
  }
  if (present === 0) return { alreadyApplied: true, removed: 0 }
  if (present !== reference.removals.length) {
    throw new Error('Cleanup is partially applied or stale; generate a new dry-run plan')
  }
  const plan = await createDocumentCleanupPlan(client, workspaceUuid, reference.selection)
  if (plan.digest !== reference.digest) throw new Error('Workspace data changed since dry-run; generate a new plan')
  if (plan.report.issues.length > 0) throw new Error(`Cleanup is blocked: ${plan.report.issues.join('; ')}`)
  await options.beforeApply?.(plan)
  const operations = client.apply('controlled-document-cleanup')
  for (const entry of plan.removals) {
    const document = entry.document
    operations.match(document._class, { _id: document._id, modifiedOn: document.modifiedOn })
    if (entry.cascadeFrom !== undefined) continue
    const attachedTo = stringField(document, 'attachedTo')
    const attachedToClass = stringField(document, 'attachedToClass')
    const collection = stringField(document, 'collection')
    if (attachedTo !== undefined && attachedToClass !== undefined && collection !== undefined) {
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
  if (options.resetSequences) {
    for (const reset of plan.counterResets) {
      operations.match(core.class.CustomSequence, { _id: reset.document._id, sequence: reset.document.sequence })
      await operations.update(reset.document, { sequence: reset.value })
    }
    for (const reset of plan.templateResets) {
      operations.match(documents.mixin.DocumentTemplate, { _id: reset.document._id, sequence: reset.document.sequence })
      await operations.updateMixin<Document, DocumentTemplate>(
        reset.document._id,
        documents.class.Document,
        reset.document.space,
        documents.mixin.DocumentTemplate,
        { sequence: reset.value }
      )
    }
  }
  if (!(await operations.commit()).result) throw new Error('Cleanup guards failed; no success was confirmed')
  for (const entry of plan.removals) {
    if ((await client.findAll(entry.document._class, { _id: entry.document._id })).length > 0) {
      throw new Error(`Cleanup verification failed: ${entry.document._id} still exists`)
    }
  }
  if (options.resetSequences) {
    for (const reset of plan.counterResets) {
      const current = (await client.findAll(core.class.CustomSequence, { _id: reset.document._id }))[0]
      if (current?.sequence !== reset.value) throw new Error(`Counter reset verification failed: ${reset.document._id}`)
    }
    for (const reset of plan.templateResets) {
      const current = (await client.findAll(documents.mixin.DocumentTemplate, { _id: reset.document._id }))[0]
      if (current?.sequence !== reset.value) {
        throw new Error(`Template hint reset verification failed: ${reset.document._id}`)
      }
    }
  }
  return { alreadyApplied: false, removed: plan.removals.length }
}
