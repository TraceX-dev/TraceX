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

import card from '@hcengineering/card'
import chunter from '@hcengineering/chunter'
import { dump, JSON_SCHEMA } from 'js-yaml'
import core, { type Class, type Doc, type Hierarchy, type ModelDb, type Ref } from '@hcengineering/core'
import process, {
  authoringDataEqual,
  exportAuthoringModel,
  validateAuthoringModelOperations,
  type AuthoringNativeDocument,
  type Process,
  type ProcessAuthoringResult
} from '@hcengineering/process'
import {
  createDefinitionPackageRelease,
  DefinitionPackageError,
  parseDefinitionPackageRelease
} from './definition-package'
import {
  hasDefinitionPackageTagDestination,
  prepareDefinitionPackageInstallation,
  TAG_PACKAGE_PARENT,
  type PreparedDefinitionPackageInstallation
} from './definition-package-installation'
import {
  compareDefinitionPackageDefinitions,
  definitionPackageComponents,
  definitionPackageDifferencePaths,
  definitionPackageImpact,
  mergeDefinitionPackageComponents,
  type DefinitionPackageComponent
} from './definition-package-model'
import { validateDefinitionPackageUpgrade } from './definition-package-plan'
import type { DefinitionPackageChange, DefinitionPackageRelease } from './definition-package-types'
import {
  stripDefinitionPackageInfo,
  type DefinitionPackageDestination,
  type DefinitionPackageDraftUpdate,
  type DefinitionPackageInstallation,
  type DefinitionPackageOwner
} from './types'

export interface DefinitionPackageReviewComponents {
  baseline?: DefinitionPackageComponent
  local?: DefinitionPackageComponent
  incoming?: DefinitionPackageComponent
  target?: DefinitionPackageComponent
}

export interface PreparedDefinitionPackageUpdate extends PreparedDefinitionPackageInstallation {
  changes: DefinitionPackageChange[]
  current: Doc[]
  removed: Doc[]
  fingerprint: string
  blocked: boolean
  blockedChanges: string[]
  reviews: Record<string, { baseline: string, local: string, incoming: string }>
  missingDependencies: boolean
  reviewComponents: Record<string, DefinitionPackageReviewComponents>
}

/** Compares definitions and separately loaded workspace counters with the baseline and verified incoming release. */
export async function prepareDefinitionPackageUpdate (
  installed: DefinitionPackageInstallation,
  incoming: DefinitionPackageRelease,
  destinations: Record<string, DefinitionPackageDestination>,
  resolutions: Readonly<Record<string, 'local' | 'upstream'>>,
  model: ModelDb,
  hierarchy: Hierarchy,
  supplementaryDocuments: readonly Doc[] = [],
  allowSameRelease = false,
  dependencyTree = false,
  draft?: DefinitionPackageDraftUpdate
): Promise<PreparedDefinitionPackageUpdate> {
  const baseline = await parseDefinitionPackageRelease(installed.release)
  const verifiedIncoming = await createDefinitionPackageRelease({
    package: incoming.package,
    source: incoming.source,
    contentHash: incoming.contentHash
  })
  if (!authoringDataEqual(baseline.package, installed.package)) {
    throw new DefinitionPackageError('package', 'The saved installation baseline does not match its metadata')
  }
  const linkedDraft = installed.draft?.id === draft?.incoming.id ? installed.draft : undefined
  const previousRevision = installed.draft === undefined ? draft?.legacyRevision : linkedDraft?.revision
  if (draft !== undefined && previousRevision !== undefined && draft.incoming.revision <= previousRevision) {
    throw new DefinitionPackageError('draft.revision', 'This draft revision is already installed or older')
  }
  const newerDraftRevision =
    previousRevision !== undefined && baseline.package.version === verifiedIncoming.package.version
  const precedence = validateDefinitionPackageUpgrade(baseline, verifiedIncoming, newerDraftRevision)
  if (precedence === 0 && !allowSameRelease && !newerDraftRevision) {
    throw new DefinitionPackageError('package.version', 'This package release is already installed')
  }
  const base = await prepareDefinitionPackageInstallation(
    baseline,
    installed.destinations,
    installed._id,
    model,
    hierarchy,
    installed.identities,
    dependencyTree
  )
  const tagParent = installed.destinations[TAG_PACKAGE_PARENT]
  if (tagParent !== undefined && hasDefinitionPackageTagDestination(verifiedIncoming.definition)) {
    const selected = destinations[TAG_PACKAGE_PARENT]
    if (selected !== undefined && selected.masterTag !== tagParent.masterTag) {
      throw new DefinitionPackageError(
        `destinations.${TAG_PACKAGE_PARENT}`,
        'The installed tag parent cannot change during an update'
      )
    }
    destinations = { ...destinations, [TAG_PACKAGE_PARENT]: selected ?? tagParent }
  }
  const next = await prepareDefinitionPackageInstallation(
    verifiedIncoming,
    destinations,
    installed._id,
    model,
    hierarchy,
    installed.identities,
    dependencyTree
  )
  next.installation.draft = draft?.incoming ?? null
  const current = new Map<string, Doc>()
  const supplementary = new Map(supplementaryDocuments.map((doc) => [doc._id, doc]))
  for (const doc of base.documents) {
    const actual = model.findObject(doc._id) ?? supplementary.get(doc._id)
    if (actual !== undefined) current.set(actual._id, actual)
    if (doc._class === process.class.Process) {
      for (const clazz of [process.class.State, process.class.Transition]) {
        for (const member of model.findAllSync(clazz, { process: doc._id as Ref<Process> })) {
          current.set(member._id, member)
        }
      }
    }
    if (doc._class === card.class.MasterTag || doc._class === card.class.Tag) {
      for (const attribute of model.findAllSync(core.class.Attribute, { attributeOf: doc._id as Ref<Class<Doc>> })) {
        current.set(attribute._id, attribute)
      }
    }
    if (doc._class === card.class.MasterTag) {
      const discussions = model.findAllSync(chunter.class.DefaultDiscussion, { ofClass: doc._id as Ref<Class<Doc>> })
      for (const discussion of discussions) {
        current.set(discussion._id, discussion)
      }
    }
    if ((doc as DefinitionPackageOwner).definitionPackageInstallation !== undefined && actual !== undefined) {
      const owner: DefinitionPackageOwner = actual
      if (
        owner.definitionPackageInstallation?.id !== installed._id ||
        (owner.definitionPackage !== undefined && owner.definitionPackage.id !== installed.package.id)
      ) {
        throw new DefinitionPackageError('package', 'Definition membership changed; refresh the installed package')
      }
    }
  }
  // Graph documents replaced by a local YAML save are discovered through their owner, not only the old mapping.
  const asDefinition = (docs: readonly Doc[]): ProcessAuthoringResult => ({
    kind: baseline.definition.kind,
    version: 2,
    docs: docs.map(stripDefinitionPackageInfo) as unknown as AuthoringNativeDocument[]
  })
  const baseDefinition = asDefinition(base.documents)
  const liveProcesses = new Set(
    [...current.values()].filter((doc) => doc._class === process.class.Process).map((doc) => String(doc._id))
  )
  const localDefinition = asDefinition(
    [...current.values()].filter(
      (doc) =>
        (doc._class !== process.class.State && doc._class !== process.class.Transition) ||
        liveProcesses.has(String((doc as unknown as { process: string }).process))
    )
  )
  const nextDefinition = asDefinition(next.documents)
  const changes = compareDefinitionPackageDefinitions(baseDefinition, localDefinition, nextDefinition)
  const baselineComponents = definitionPackageComponents(baseDefinition)
  const localComponents = definitionPackageComponents(localDefinition)
  const incomingComponents = definitionPackageComponents(nextDefinition)
  const findings = new Map(changes.map((change) => [change.key, change]))
  const reviewSource = (components: ReturnType<typeof definitionPackageComponents>, key: string): string =>
    dump(
      Object.fromEntries(
        Object.entries(components.get(key)?.documents ?? {}).map(([id, value]) => [
          id,
          {
            ...value.document,
            ...(value.order !== undefined ? { $order: value.order } : {})
          }
        ])
      ),
      { noRefs: true, noCompatMode: true, lineWidth: 120, schema: JSON_SCHEMA }
    )
  const reviews = Object.fromEntries(
    changes.map((change) => [
      change.key,
      {
        baseline: reviewSource(baselineComponents, change.key),
        local: reviewSource(localComponents, change.key),
        incoming: reviewSource(incomingComponents, change.key)
      }
    ])
  )
  const target = new Map<string, Doc>()
  const nextById = new Map(next.documents.map((doc) => [String(doc._id), doc]))
  let blocked = false
  const blockedChanges: string[] = []
  for (const key of new Set([...localComponents.keys(), ...incomingComponents.keys(), ...findings.keys()])) {
    const change = findings.get(key)
    const conflict = change?.resolution === 'conflict'
    if (conflict && resolutions[key] === undefined) blocked = true
    const local = localComponents.get(key)
    const incomingComponent = incomingComponents.get(key)
    const merged = change?.resolution === 'merged' || conflict
    const useIncoming =
      resolutions[key] === 'upstream' || (change?.resolution === 'upstream' && resolutions[key] !== 'local')
    const component =
      resolutions[key] === 'local' && !conflict
        ? local
        : merged
          ? mergeDefinitionPackageComponents(baselineComponents.get(key), local, incomingComponent, resolutions[key])
              .component
          : useIncoming
            ? incomingComponent
            : local
    // Compatibility is checked against the effective merged target. Unchanged
    // native properties and additive definitions require no data transformation.
    if (change !== undefined && !authoringDataEqual(local, component)) {
      const impact = definitionPackageImpact(local, component)
      changes[changes.indexOf(change)] = {
        ...change,
        ...impact,
        paths: [...new Set([...change.paths, ...definitionPackageDifferencePaths(local, component)])].sort()
      }
      if (local !== undefined && impact.impact === 'destructive') {
        blocked = true
        blockedChanges.push(key)
      }
    }
    for (const [id, entry] of Object.entries(component?.documents ?? {})) {
      const actual = current.get(id)
      const incomingDoc = nextById.get(id)
      const raw = actual ?? incomingDoc
      if (raw === undefined) continue
      const doc = structuredClone(raw)
      const metadata = new Set([
        'createdOn',
        'createdBy',
        'modifiedOn',
        'modifiedBy',
        'rank',
        ...(doc._class === core.class.Sequence || doc._class === core.class.CustomSequence ? ['sequence'] : [])
      ])
      for (const property of Object.keys(doc)) {
        const defaultFlag =
          doc._class === core.class.Attribute &&
          ['hidden', 'readonly', 'required', 'automationOnly'].includes(property) &&
          Reflect.get(doc, property) === false
        if (!metadata.has(property) && !defaultFlag && !(property in entry.document)) {
          Reflect.deleteProperty(doc, property)
        }
      }
      Object.assign(doc, structuredClone(entry.document))
      if (entry.order !== local?.documents[id]?.order && incomingDoc !== undefined && 'rank' in incomingDoc) {
        Reflect.set(doc, 'rank', incomingDoc.rank)
      }
      target.set(id, doc)
    }
  }

  for (const doc of target.values()) {
    const actual: (Doc & { rank?: string }) | undefined = current.get(doc._id)
    if (doc._class === process.class.Process && actual?.rank !== undefined) {
      Reflect.set(doc, 'rank', actual.rank)
    }
    const nextDoc: DefinitionPackageOwner | undefined = nextById.get(doc._id)
    if (nextDoc?.definitionPackageInstallation !== undefined) {
      const member: DefinitionPackageOwner = doc
      member.definitionPackageInstallation = nextDoc.definitionPackageInstallation
      if (nextDoc.definitionPackage !== undefined) member.definitionPackage = nextDoc.definitionPackage
    }
  }
  let missingDependencies = false
  const incomingRoots = new Set(
    verifiedIncoming.definition.docs
      .filter((doc) => doc._class === process.class.Process)
      .map((doc) => next.installation.identities[doc._id])
  )
  const processSlots = new Map<string, Set<string>>()
  for (const source of [...baseline.definition.docs, ...verifiedIncoming.definition.docs]) {
    if (source._class !== process.class.Process) continue
    const id = next.installation.identities[source._id] ?? installed.identities[source._id]
    const slots = processSlots.get(id) ?? new Set<string>()
    const definition = source as unknown as Process
    for (const [key, slot] of Object.entries(definition.requiredSlots ?? {})) {
      if (slot.slotKind === 'process') slots.add(key)
    }
    processSlots.set(id, slots)
  }
  for (const document of target.values()) {
    if (document._class !== process.class.Process) continue
    const proc = document as Process
    // Bound definitions retain bindings but no longer carry requiredSlots.
    for (const key of processSlots.get(proc._id) ?? []) {
      const dependency = proc.bindings?.[key]
      if (dependency !== undefined && incomingRoots.has(dependency) && !target.has(dependency)) {
        missingDependencies = true
        blocked = true
      }
    }
  }
  if (!blocked) {
    const checked = asDefinition([...target.values()])
    exportAuthoringModel(checked.docs, checked.kind)
    validateAuthoringModelOperations(checked.docs, model, hierarchy)
    const fields = new Map<string, string>()
    for (const doc of checked.docs) {
      if (doc._class !== core.class.Attribute) continue
      const key = JSON.stringify([doc.attributeOf, doc.name])
      const previous = fields.get(key)
      if (previous !== undefined && previous !== doc._id) {
        throw new DefinitionPackageError('fields', `A local field already uses the stored name ${String(doc.name)}`)
      }
      fields.set(key, doc._id)
    }
  }
  const targetComponents = definitionPackageComponents(asDefinition([...target.values()]))
  const snapshot = [...current.values()].sort((a, b) => String(a._id).localeCompare(String(b._id)))
  return {
    ...next,
    documents: [...target.values()],
    changes,
    current: snapshot,
    removed: snapshot.filter((doc) => !target.has(doc._id)),
    fingerprint: JSON.stringify(snapshot),
    blocked,
    blockedChanges,
    reviews,
    reviewComponents: Object.fromEntries(
      changes.map((change) => [
        change.key,
        {
          baseline: baselineComponents.get(change.key),
          local: localComponents.get(change.key),
          incoming: incomingComponents.get(change.key),
          target: targetComponents.get(change.key)
        }
      ])
    ),
    missingDependencies
  }
}
