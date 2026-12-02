// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import core, {
  generateId,
  type ApplyOperations,
  type AttachedDoc,
  type Doc,
  type DocumentQuery,
  type Ref,
  type Sequence,
  type TxCreateDoc,
  type TxUpdateDoc
} from '@hcengineering/core'
import marketplace, {
  MarketplaceError,
  prepareDefinitionPackageTreeInstallation,
  prepareDefinitionPackageTreeUpdate,
  resolveDefinitionPackageDependencies,
  parseDefinitionPackageRelease,
  type DefinitionPackageDestination,
  type DefinitionPackageDraft,
  type DefinitionPackageInstallation,
  type DefinitionPackageOwner,
  type DefinitionPackageRelease,
  type PreparedDefinitionPackageTreeUpdate,
  type ResolvedDefinitionPackage
} from '@hcengineering/marketplace'
import { getClient } from '@hcengineering/presentation'
import process, { authoringDataEqual } from '@hcengineering/process'
import card from '@hcengineering/card'
import { downloadCatalogRelease, getMarketplaceClient, hasMarketplace } from './catalog'

/** Resolves every pinned release with the viewing account's catalog permissions. */
export async function resolvePackageInstallation (
  release: DefinitionPackageRelease
): Promise<ResolvedDefinitionPackage> {
  return await resolveDefinitionPackageDependencies(release, async (dependency) => {
    return await parseDefinitionPackageRelease(await getMarketplaceClient().download(dependency, dependency.version))
  })
}

function definitionData (doc: Doc): Record<string, unknown> {
  const { _id, _class, space, createdOn, createdBy, modifiedOn, modifiedBy, ...data } = doc
  return data
}

async function createDefinition (apply: ApplyOperations, doc: Doc): Promise<void> {
  const { _id, _class, space, createdOn, createdBy, modifiedOn, modifiedBy, ...data } = doc
  if (getClient().getHierarchy().isDerived(_class, core.class.AttachedDoc)) {
    const { attachedTo, attachedToClass, collection, ...values } = data as unknown as AttachedDoc
    await apply.addCollection(_class, space, attachedTo, attachedToClass, collection, values, _id as Ref<AttachedDoc>)
  } else await apply.createDoc(_class, space, data, _id)
}

function draftSnapshot (draft: DefinitionPackageDraft): DocumentQuery<DefinitionPackageDraft> {
  return { _id: draft._id, space: draft.space, author: draft.author, revision: draft.revision, release: draft.release }
}

async function checkDraft (draft: DefinitionPackageDraft, release: DefinitionPackageRelease): Promise<void> {
  const current = await getClient().findOne(marketplace.class.DefinitionPackageDraft, draftSnapshot(draft))
  if (
    current === undefined ||
    (await parseDefinitionPackageRelease(current.release)).contentHash !== release.contentHash
  ) {
    throw new Error('The package draft changed; reopen it and review the latest revision')
  }
}

async function findLegacyDraftRevision (
  installation: DefinitionPackageInstallation,
  draft: DefinitionPackageDraft
): Promise<number | undefined> {
  const client = getClient()
  const history = {
    objectClass: marketplace.class.DefinitionPackageDraft,
    objectId: draft._id,
    objectSpace: draft.space,
    modifiedOn: { $lte: installation.modifiedOn }
  }
  const [created, updated] = await Promise.all([
    client.findOne<TxCreateDoc<DefinitionPackageDraft>>(core.class.TxCreateDoc, {
      ...history,
      'attributes.release': installation.release
    }),
    client.findAll<TxUpdateDoc<DefinitionPackageDraft>>(core.class.TxUpdateDoc, {
      ...history,
      'operations.release': installation.release
    })
  ])
  const revision = [created?.attributes.revision, ...updated.map((tx) => tx.operations.revision)].find(
    (revision) => revision !== undefined && revision > 0 && revision < draft.revision
  )
  if (revision === undefined) return undefined

  const parents = await client.findAll(marketplace.class.DefinitionPackageInstallation, {
    dependencies: { $exists: true }
  })
  if (parents.some((parent) => Object.values(parent.dependencies ?? {}).includes(installation._id))) return undefined

  const { id, author, version } = installation.package
  if (author !== undefined && hasMarketplace()) {
    try {
      const published = await parseDefinitionPackageRelease(await downloadCatalogRelease({ id, author }, version))
      const baseline = await parseDefinitionPackageRelease(installation.release)
      if (published.contentHash === baseline.contentHash) return undefined
    } catch (cause) {
      if (!(cause instanceof MarketplaceError) || cause.status !== 404) throw cause
    }
  }
  return revision
}

/** Applies the complete validated definition set and its installation record in one workspace batch. */
export async function installDefinitionPackage (
  release: DefinitionPackageRelease,
  destinations: Record<string, DefinitionPackageDestination>,
  draft?: DefinitionPackageDraft
): Promise<Ref<DefinitionPackageInstallation>> {
  const client = getClient()
  if (draft !== undefined) await checkDraft(draft, release)
  const id = generateId<DefinitionPackageInstallation>()
  const prepared = await prepareDefinitionPackageTreeInstallation(
    await resolvePackageInstallation(release),
    destinations,
    id,
    client.getModel(),
    client.getHierarchy()
  )
  const apply = client.apply('Install definition package')
  if (draft !== undefined) {
    prepared.installation.draft = { id: draft._id, revision: draft.revision }
    apply.match(marketplace.class.DefinitionPackageDraft, draftSnapshot(draft))
  }
  for (const doc of prepared.documents) {
    apply.notMatch(doc._class, { _id: doc._id })
    await createDefinition(apply, doc)
  }
  for (const record of prepared.installations) {
    apply.notMatch(marketplace.class.DefinitionPackageInstallation, { _id: record.id })
    await apply.createDoc(
      marketplace.class.DefinitionPackageInstallation,
      core.space.Configuration,
      record.installation,
      record.id
    )
  }
  if (!(await apply.commit(true)).result) throw new Error('Installing the package failed')
  return id
}

/** Loads identifier counters outside ModelDb before comparing the installed package. */
export async function reviewDefinitionPackageUpdate (
  installation: DefinitionPackageInstallation,
  incoming: DefinitionPackageRelease,
  destinations: Record<string, DefinitionPackageDestination>,
  resolutions: Readonly<Record<string, 'local' | 'upstream'>>,
  draft?: DefinitionPackageDraft
): Promise<PreparedDefinitionPackageTreeUpdate> {
  const client = getClient()
  let legacyRevision: number | undefined
  if (draft !== undefined) {
    await checkDraft(draft, incoming)
    if (
      installation.draft === undefined &&
      installation.package.id === incoming.package.id &&
      installation.package.author === incoming.package.author &&
      installation.package.version === incoming.package.version
    ) {
      legacyRevision = await findLegacyDraftRevision(installation, draft)
    }
  }
  const installations = new Map<string, DefinitionPackageInstallation>()
  const load = async (current: DefinitionPackageInstallation): Promise<void> => {
    if (installations.has(current._id)) throw new Error('Cyclic or shared dependency installation records')
    if (installations.size >= 100) throw new Error('Package dependency graph exceeds 100 installations')
    installations.set(current._id, current)
    for (const id of Object.values(current.dependencies ?? {})) {
      const child = await client.findOne(marketplace.class.DefinitionPackageInstallation, { _id: id })
      if (child !== undefined) await load(child)
    }
  }
  await load(installation)
  const baselines = await Promise.all(
    [...installations.values()].map(async (record) => ({
      record,
      baseline: await parseDefinitionPackageRelease(record.release)
    }))
  )
  const ids = baselines.flatMap(({ record, baseline }) =>
    baseline.definition.docs
      .filter((doc) => doc._class === core.class.Sequence || doc._class === core.class.CustomSequence)
      .map((doc) => record.identities[doc._id] as Ref<Sequence>)
  )
  const sequences = ids.length === 0 ? [] : await client.findAll(core.class.Sequence, { _id: { $in: ids } })
  return await prepareDefinitionPackageTreeUpdate(
    installation,
    await resolvePackageInstallation(incoming),
    destinations,
    resolutions,
    installations,
    client.getModel(),
    client.getHierarchy(),
    sequences,
    false,
    draft === undefined ? undefined : { incoming: { id: draft._id, revision: draft.revision }, legacyRevision }
  )
}

/** Rechecks the reviewed model snapshot and applies an update with workspace transaction conditions. */
export async function updateDefinitionPackage (
  installation: DefinitionPackageInstallation,
  incoming: DefinitionPackageRelease,
  destinations: Record<string, DefinitionPackageDestination>,
  resolutions: Readonly<Record<string, 'local' | 'upstream'>>,
  fingerprint: string,
  draft?: DefinitionPackageDraft
): Promise<void> {
  const client = getClient()
  const current = await client.findOne(marketplace.class.DefinitionPackageInstallation, { _id: installation._id })
  if (
    current === undefined ||
    current.release !== installation.release ||
    !authoringDataEqual(current.draft, installation.draft)
  ) {
    throw new Error('The installed package changed; reopen the update')
  }
  const prepared = await reviewDefinitionPackageUpdate(current, incoming, destinations, resolutions, draft)
  if (prepared.blocked) throw new Error('Resolve package conflicts and unsupported changes before updating')
  if (prepared.fingerprint !== fingerprint) throw new Error('Local definitions changed; review the update again')
  const apply = client.apply('Update definition package')
  if (draft !== undefined) apply.match(marketplace.class.DefinitionPackageDraft, draftSnapshot(draft))
  for (const doc of prepared.current) {
    apply.match(doc._class, { _id: doc._id, modifiedOn: doc.modifiedOn })
    if (doc._class === process.class.Process) {
      for (const clazz of [process.class.State, process.class.Transition]) {
        apply.notMatch<Doc>(clazz, { process: doc._id, _id: { $nin: prepared.current.map((item) => item._id) } })
      }
    }
    if (doc._class === card.class.MasterTag || doc._class === card.class.Tag) {
      apply.notMatch<Doc>(core.class.Attribute, {
        attributeOf: doc._id,
        _id: { $nin: prepared.current.map((item) => item._id) }
      })
    }
  }
  for (const doc of prepared.removed) await apply.removeDoc(doc._class, doc.space, doc._id)
  for (const doc of prepared.documents) {
    const existing =
      prepared.current.find((current) => current._id === doc._id) ?? client.getModel().findObject(doc._id)
    if (existing === undefined) {
      apply.notMatch(doc._class, { _id: doc._id })
      await createDefinition(apply, doc)
      continue
    }
    const values = definitionData(doc)
    if (authoringDataEqual(values, definitionData(existing))) continue
    const unset = Object.fromEntries(
      Object.keys(existing)
        .filter(
          (key) =>
            !['_id', '_class', 'space', 'createdOn', 'createdBy', 'modifiedOn', 'modifiedBy'].includes(key) &&
            !(key in values)
        )
        .map((key) => [key, true])
    )
    await apply.updateDoc(doc._class, doc.space, doc._id, { ...values, $unset: unset })
  }
  for (const record of prepared.installations) {
    if (record.current === undefined) {
      apply.notMatch(marketplace.class.DefinitionPackageInstallation, { _id: record.id })
      await apply.createDoc(
        marketplace.class.DefinitionPackageInstallation,
        core.space.Configuration,
        record.installation,
        record.id
      )
    } else {
      apply.match(record.current._class, {
        _id: record.id,
        modifiedOn: record.current.modifiedOn,
        release: record.current.release,
        'draft.revision': record.current.draft?.revision ?? { $exists: false }
      })
      if (!authoringDataEqual(definitionData(record.current), record.installation)) {
        await apply.updateDoc(record.current._class, record.current.space, record.id, record.installation)
      }
    }
  }
  if (!(await apply.commit(true)).result) throw new Error('Updating the package failed; refresh and review again')
}

/** Detaches package ownership metadata while retaining every installed definition and its runtime data. */
export async function disconnectDefinitionPackage (installation: DefinitionPackageInstallation): Promise<void> {
  const client = getClient()
  const apply = client.apply('Disconnect definition package')
  for (const localId of Object.values(installation.identities)) {
    const id = localId as Ref<Doc>
    const doc = client.getModel().findObject<DefinitionPackageOwner>(id)
    if (doc?.definitionPackageInstallation?.id !== installation._id) continue
    await apply.updateDoc<DefinitionPackageOwner>(doc._class, doc.space, doc._id, {
      $unset: {
        definitionPackageInstallation: true,
        ...(doc.definitionPackage?.id === installation.package.id ? { definitionPackage: true } : {})
      }
    })
  }
  await apply.removeDoc(installation._class, installation.space, installation._id)
  if (!(await apply.commit(true)).result) throw new Error('Disconnecting the package failed')
}
