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
import core, { type ApplyOperations, type AttachedDoc, type Hierarchy, type Ref } from '@hcengineering/core'
import marketplace, {
  DefinitionPackageError,
  getDefinitionPackageProcessSlots,
  hasDefinitionPackageTagDestination,
  parseDefinitionPackageRelease,
  prepareDefinitionPackageTreeInstallation,
  resolveDefinitionPackageDependencies,
  TAG_PACKAGE_PARENT,
  type DefinitionPackageDestination,
  type DefinitionPackageDraft,
  type DefinitionPackageInstallation,
  type DefinitionPackageRelease,
  type PreparedDefinitionPackageTree
} from '@hcengineering/marketplace'
import process, { authoringDataEqual, type Process, type SlotModel } from '@hcengineering/process'
import { createHash } from 'node:crypto'
import { getPackageCatalog, PackageDiscoveryError, readCatalogPackageRelease } from './package-discovery'
import { applyPackageToDoTitles, installedToDoTitlesMatch, resolvePackageToDoTitles } from './package-todo-titles'
import { findActiveCardType } from './tools/card/type-access'
import {
  packageGetDraftToolId,
  packageInspectInstalledToolId,
  packageInstallDraftToolId
} from './tools/package/tool-ids'
import type { WorkspaceConnection } from './workspace'

export const PACKAGE_DRAFT_SCOPE = 'Save package draft'

export interface DraftDestinationInput {
  masterTag: string
  bindings?: Record<string, string>
}

interface DraftDestinationRequirement {
  member: string
  name?: string
  externalSlots: Record<string, SlotModel>
  autoStart?: boolean
}

/** Returns the explicit destination inputs for installing this draft revision. */
export function draftDestinationRequirements (release: DefinitionPackageRelease): DraftDestinationRequirement[] {
  if (release.definition.kind === 'card') {
    return hasDefinitionPackageTagDestination(release.definition)
      ? [{ member: TAG_PACKAGE_PARENT, externalSlots: {} }]
      : []
  }
  const members = release.definition.docs.filter((doc) => doc._class === process.class.Process) as unknown as Process[]
  return members.map((member) => ({
    member: member._id,
    name: member.name,
    externalSlots: getDefinitionPackageProcessSlots(member, members),
    autoStart: member.autoStart === true
  }))
}

/** Stages all validated definitions and installation records in one conditional batch. */
export async function stagePackageInstallation (
  batch: ApplyOperations,
  hierarchy: Hierarchy,
  prepared: PreparedDefinitionPackageTree
): Promise<void> {
  for (const doc of prepared.documents) {
    const { _id, _class, space, createdOn, createdBy, modifiedOn, modifiedBy, ...data } = doc
    batch.notMatch(_class, { _id })
    if (hierarchy.isDerived(_class, core.class.AttachedDoc)) {
      const { attachedTo, attachedToClass, collection, ...values } = data as unknown as AttachedDoc
      await batch.addCollection(_class, space, attachedTo, attachedToClass, collection, values, _id as Ref<AttachedDoc>)
    } else {
      await batch.createDoc(_class, space, data, _id)
    }
  }
  for (const record of prepared.installations) {
    batch.notMatch(marketplace.class.DefinitionPackageInstallation, { _id: record.id })
    await batch.createDoc(
      marketplace.class.DefinitionPackageInstallation,
      core.space.Configuration,
      record.installation,
      record.id
    )
  }
}

function normalizeDestinations (
  release: DefinitionPackageRelease,
  input: Record<string, DraftDestinationInput>
): Record<string, DefinitionPackageDestination> {
  const requirements = draftDestinationRequirements(release)
  const knownMembers = new Set(requirements.map(({ member }) => member))
  for (const member of Object.keys(input)) {
    if (!knownMembers.has(member)) throw new DefinitionPackageError(`destinations.${member}`, 'Unknown destination')
  }
  const entries = requirements.map(({ member, externalSlots }): [string, DefinitionPackageDestination] => {
    const path = `destinations.${member}`
    const destination = Object.hasOwn(input, member) ? input[member] : undefined
    if (destination === undefined) throw new DefinitionPackageError(path, 'Select a destination card type or tag')
    const bindings = destination.bindings ?? {}
    const sortedSlots = Object.keys(bindings).sort()
    for (const key of sortedSlots) {
      if (!Object.hasOwn(externalSlots, key)) {
        throw new DefinitionPackageError(`${path}.bindings.${key}`, 'Unknown external slot')
      }
    }
    return [
      member,
      {
        masterTag: destination.masterTag as Ref<MasterTag>,
        bindings: Object.fromEntries(sortedSlots.map((key) => [key, bindings[key]]))
      }
    ]
  })
  return Object.fromEntries(entries)
}

/** Installs an authorized draft revision and its locked dependencies in the selected workspace. */
export async function installPackageDraft (
  connection: WorkspaceConnection,
  draft: DefinitionPackageDraft,
  release: DefinitionPackageRelease,
  input: Record<string, DraftDestinationInput>,
  marketplaceUrl: string | undefined,
  accountToken: string,
  requestedTitles?: Record<string, string>
): Promise<Record<string, unknown>> {
  const { client } = connection
  const destinations = normalizeDestinations(release, input)
  const todoTitles = resolvePackageToDoTitles(release.definition, requestedTitles)
  const orderedDestinations = Object.keys(destinations)
    .sort()
    .map((key) => [key, destinations[key]])
  const id = createHash('sha256')
    .update(JSON.stringify([packageInstallDraftToolId, draft._id, orderedDestinations]))
    .digest('hex')
    .slice(0, 24) as Ref<DefinitionPackageInstallation>
  const installationClass = marketplace.class.DefinitionPackageInstallation
  const installQuery = { space: core.space.Configuration, 'draft.id': draft._id }
  const snapshot = {
    _id: draft._id,
    space: draft.space,
    author: draft.author,
    revision: draft.revision,
    modifiedOn: draft.modifiedOn
  }
  const stale = (): PackageDiscoveryError =>
    new PackageDiscoveryError('draft_conflict', `The draft changed. Reload it with ${packageGetDraftToolId}.`)
  const titleConflict = (record: DefinitionPackageInstallation): PackageDiscoveryError =>
    new PackageDiscoveryError(
      'todo_title_conflict',
      `The existing installation ${record._id} has different To-do titles. Inspect it with ${packageInspectInstalledToolId}.`
    )
  const matchesRevision = async (record: DefinitionPackageInstallation): Promise<boolean> =>
    record.draft?.revision === draft.revision &&
    (await parseDefinitionPackageRelease(record.release)).contentHash === release.contentHash
  const result = (
    installationId: Ref<DefinitionPackageInstallation>,
    record: Pick<DefinitionPackageInstallation, 'identities' | 'dependencies'>,
    created: boolean
  ): Record<string, unknown> => ({
    installationId,
    created,
    draftId: draft._id,
    revision: draft.revision,
    package: release.package,
    contentHash: release.contentHash,
    destinations,
    processes: release.definition.docs
      .filter((doc) => doc._class === process.class.Process)
      .map((doc) => ({
        member: doc._id,
        processId: record.identities[doc._id],
        typeId: destinations[doc._id]?.masterTag ?? record.identities[String(doc.masterTag)],
        autoStart: doc.autoStart === true
      })),
    cardTypes: release.definition.docs
      .filter((doc) => doc._class === card.class.MasterTag || doc._class === card.class.Tag)
      .map((doc) => ({ member: doc._id, typeId: record.identities[doc._id] })),
    dependencyInstallations: record.dependencies ?? {}
  })
  const existing = (await client.findAll(installationClass, installQuery)).filter((record) =>
    authoringDataEqual(record.destinations, destinations)
  )
  if (existing.length > 0) {
    const [record] = existing
    if (existing.length !== 1 || !(await matchesRevision(record))) {
      throw new PackageDiscoveryError(
        'draft_installation_conflict',
        `Review installation ${record._id} with ${packageInspectInstalledToolId} before applying another revision to these destinations.`
      )
    }
    if (!(await installedToDoTitlesMatch(client, record.identities, todoTitles))) throw titleConflict(record)
    return result(record._id, record, false)
  }

  const resolved = await resolveDefinitionPackageDependencies(
    release,
    async (dependency) =>
      (await readCatalogPackageRelease(getPackageCatalog(marketplaceUrl, accountToken), dependency, dependency.version))
        .release
  )
  const hierarchy = client.getHierarchy()
  const prepared = await prepareDefinitionPackageTreeInstallation(
    resolved,
    destinations,
    id,
    client.getModel(),
    hierarchy
  )
  prepared.installation.draft = { id: draft._id, revision: draft.revision }
  applyPackageToDoTitles(prepared, todoTitles)

  const pending = new Set(prepared.documents.map((doc) => doc._id))
  const ownerIds = new Set(
    prepared.installations.flatMap(({ installation }) =>
      Object.values(installation.destinations)
        .map(({ masterTag }) => masterTag)
        .filter((id) => !pending.has(id))
    )
  )
  const owners = await Promise.all([...ownerIds].map(async (ownerId) => await findActiveCardType(client, ownerId)))
  const batch = client.apply(PACKAGE_DRAFT_SCOPE)
  batch.match(marketplace.class.DefinitionPackageDraft, snapshot)
  for (const owner of owners) {
    batch.match(owner._class, { _id: owner._id, space: core.space.Model, removed: { $ne: true } })
  }
  await stagePackageInstallation(batch, hierarchy, prepared)
  if ((await batch.commit()).result) return result(id, prepared.installation, true)

  if ((await client.findOne(marketplace.class.DefinitionPackageDraft, snapshot)) === undefined) throw stale()
  const concurrent = await client.findOne(installationClass, { ...installQuery, _id: id })
  if (
    concurrent !== undefined &&
    authoringDataEqual(concurrent.destinations, destinations) &&
    (await matchesRevision(concurrent))
  ) {
    if (!(await installedToDoTitlesMatch(client, concurrent.identities, todoTitles))) throw titleConflict(concurrent)
    return result(id, concurrent, false)
  }
  throw new PackageDiscoveryError(
    'draft_installation_conflict',
    'The installation could not be applied. Reload the draft, its destinations and workspace installations.'
  )
}
