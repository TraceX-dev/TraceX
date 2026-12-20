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

import chunter from '@hcengineering/chunter'
import core, {
  type AnyAttribute,
  getReferenceFilterClasses,
  type ArrOf,
  type Association,
  type AttachedData,
  type AttachedDoc,
  type Class,
  ClassifierKind,
  type Data,
  type Doc,
  type EnumOf,
  type Hierarchy,
  type ModelDb,
  type Ref,
  type RefTo,
  type Sequence,
  type TypeIdentifier
} from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'
import { getClient, isEmbeddedRasterImage } from '@hcengineering/presentation'
import marketplace, {
  hasDefinitionPackageTagDestination,
  stripDefinitionPackageInfo,
  TAG_PACKAGE_PARENT,
  parseDefinitionPackageRelease,
  withDefinitionPackageDependencies,
  type DefinitionPackageOwner
} from '@hcengineering/marketplace'
import process, {
  exportAuthoringModel,
  compileProcessYaml,
  getAuthoringProcessIdentities,
  getAuthoringCatalog,
  parseProcessImport,
  cloneAuthoringModule,
  validateAuthoringModelOperations,
  type AuthoringNativeDocument
} from '@hcengineering/process'
import view from '@hcengineering/view'
import { deepEqual } from 'fast-equals'
import card from './plugin'

export async function importModule (json: string, createNew: boolean = false): Promise<void> {
  try {
    const rawData = parseProcessImport(json, 'card', getClient().getModel())
    let data = Array.from(new Map(rawData.map((d) => [d._id, d])).values())
    const client = getClient()
    const m = client.getModel()
    const h = client.getHierarchy()
    if (!json.trimStart().startsWith('[')) {
      validateAuthoringModelOperations(data as unknown as AuthoringNativeDocument[], m, h)
      if (createNew) data = cloneAuthoringModule(data, m, h)
    }
    const sequenceIds = data.filter(isSequence).map((doc) => doc._id)
    const existingSequences: Sequence[] =
      sequenceIds.length > 0 ? await client.findAll(core.class.Sequence, { _id: { $in: sequenceIds } }) : []
    const sequences = new Map(existingSequences.map((doc) => [doc._id, doc]))
    const apply = client.apply('Import')
    for (const elem of data) {
      if (isSequence(elem)) {
        const existing = sequences.get(elem._id)
        if (existing === undefined) {
          apply.notMatch(core.class.Sequence, { _id: elem._id })
          await apply.createDoc(elem._class, elem.space, stripData(elem), elem._id)
        } else {
          apply.match(existing._class, { _id: existing._id })
          const { sequence: incomingCounter, ...newData } = stripData(elem)
          const { sequence: currentCounter, ...oldData } = stripData(existing)
          if (!deepEqual(newData, oldData)) {
            await apply.updateDoc(existing._class, existing.space, existing._id, newData)
          }
        }
        continue
      }
      const existing = m.findObject(elem._id)
      if (existing !== undefined) {
        const newData = stripData(elem)
        const oldData = stripData(existing)
        if (!deepEqual(newData, oldData)) {
          await apply.updateDoc(elem._class, existing.space, elem._id, newData)
        }
        continue
      }
      if (h.isDerived(elem._class, core.class.AttachedDoc)) {
        const attachedDoc = elem as AttachedDoc
        await apply.addCollection(
          attachedDoc._class,
          attachedDoc.space,
          attachedDoc.attachedTo,
          attachedDoc.attachedToClass,
          attachedDoc.collection,
          stripAttached(attachedDoc),
          attachedDoc._id
        )
      } else {
        const createData =
          elem._class === core.class.Association
            ? {
                extends: core.class.Relation,
                kind: ClassifierKind.CLASS,
                label: core.string.Relation,
                ...stripData(elem)
              }
            : stripData(elem)
        await apply.createDoc(elem._class, elem.space, createData, elem._id)
      }
    }
    const result = await apply.commit(true)
    if (!result?.result) throw new Error('Importing the card module failed')
  } catch (e) {
    console.error('Failed to import process module:', e)
    throw e
  }
}

function isSequence (doc: Doc): doc is Sequence {
  return doc._class === core.class.Sequence || doc._class === core.class.CustomSequence
}

function stripAttached (doc: AttachedDoc): AttachedData<AttachedDoc> {
  const { collection, attachedTo, attachedToClass, ...rest } = strip(doc)
  return rest
}

function stripData<T extends Doc> (doc: T): Data<T> {
  const { _id, _class, space, ...rest } = strip(doc)
  return rest as Data<T>
}

export async function exportModule (_id: Ref<Class<Doc>>, format: 'json' | 'yaml' = 'json'): Promise<string> {
  return await exportModules([_id], format)
}

/** Exports all recorded card-module package owners, including their shared dependencies once. */
export async function exportModulePackageSource (ids: Array<Ref<Class<Doc>>>): Promise<string> {
  const client = getClient()
  const model = client.getModel()
  const installations = new Set(
    ids
      .map((id) => model.findObject<DefinitionPackageOwner>(id)?.definitionPackageInstallation?.id)
      .filter((id) => id !== undefined)
  )
  if (installations.size > 1) throw new Error('Package owners belong to different installations')
  const installationId = [...installations][0]
  const installation =
    installationId === undefined
      ? undefined
      : await client.findOne(marketplace.class.DefinitionPackageInstallation, { _id: installationId })
  if (installationId !== undefined && installation === undefined) {
    throw new Error('The package installation is unavailable')
  }
  const baseline = installation === undefined ? undefined : await parseDefinitionPackageRelease(installation.release)
  const tagOnly =
    ids.length > 0 &&
    ids.every((id) => model.findObject(id)?._class === card.class.Tag) &&
    baseline?.definition.docs.every((doc) => doc._class !== card.class.MasterTag) !== false
  const source = await exportModules(ids, 'yaml', tagOnly)
  if (installation === undefined && !tagOnly) return source
  const exported = compileProcessYaml(source).docs
  const excluded = new Set(
    exported
      .filter((doc) => {
        if (doc._class !== process.class.Process) return false
        const membership = model.findObject<DefinitionPackageOwner>(
          doc._id as Ref<DefinitionPackageOwner>
        )?.definitionPackageInstallation
        return membership !== undefined && membership.id !== installationId
      })
      .map((doc) => doc._id)
  )
  const native = exported.filter((doc) => !excluded.has(doc._id) && !excluded.has(String(doc.process)))
  const mapping = new Map(
    [...native.map((doc) => doc._id), ...getAuthoringProcessIdentities(native)].map((id) => [id, id])
  )
  for (const [original, local] of Object.entries(installation?.identities ?? {})) mapping.set(local, original)
  if (tagOnly && (baseline === undefined || hasDefinitionPackageTagDestination(baseline.definition))) {
    const types = new Set(native.filter((doc) => doc._class === card.class.Tag).map((doc) => doc._id))
    const roots = native.filter(
      (doc) => doc._class === card.class.Tag && typeof doc.extends === 'string' && !types.has(doc.extends)
    )
    const parents = new Set(roots.map((doc) => String(doc.extends)))
    const parent =
      installation === undefined ? [...parents][0] : installation.destinations[TAG_PACKAGE_PARENT]?.masterTag
    if (parent === undefined || parents.size !== 1 || !parents.has(parent)) {
      throw new Error('The standalone tag package must have a shared parent matching its installation')
    }
    if (parent !== card.class.Card) mapping.set(parent, TAG_PACKAGE_PARENT)
    else for (const root of roots) root.extends = TAG_PACKAGE_PARENT
  }
  const documents = cloneAuthoringModule(native as unknown as Doc[], model, client.getHierarchy(), mapping)
  return withDefinitionPackageDependencies(
    exportAuthoringModel(documents, 'card', getAuthoringCatalog(model)),
    baseline?.dependencies ?? {}
  )
}

async function exportModules (ids: Array<Ref<Class<Doc>>>, format: 'json' | 'yaml', tagOnly = false): Promise<string> {
  const client = getClient()
  const model = client.getModel()
  const hierarchy = client.getHierarchy()
  const roots = new Set(ids)
  const moduleTypes = new Set(roots)
  const associations = new Map<Ref<Association>, Association>()
  // Iteration also visits types added through inheritance or associations, once per identity.
  for (const id of moduleTypes) {
    if (id === card.class.Card) continue
    const type = model.findObject(id)
    if (type === undefined) continue
    if (!roots.has(id) && type._class !== card.class.MasterTag && type._class !== card.class.Tag) continue
    for (const descendant of hierarchy.getDescendants(id)) {
      const child = hierarchy.getClass(descendant)
      if (child.extends === id && (!tagOnly || child._class === card.class.Tag)) moduleTypes.add(descendant)
    }
    for (const association of [
      ...model.findAllSync(core.class.Association, { classA: id }),
      ...model.findAllSync(core.class.Association, { classB: id })
    ]) {
      associations.set(association._id, association)
      if (!tagOnly) moduleTypes.add(association.classA === id ? association.classB : association.classA)
    }
  }

  const processed = new Set<Ref<Doc>>()
  const res: Doc[] = []
  const scope = tagOnly ? moduleTypes : undefined
  for (const id of moduleTypes) res.push(...(await exportType(id, processed, format === 'yaml', scope)))
  for (const association of associations.values()) {
    for (const [, attr] of hierarchy.getOwnAttributes(association._id)) {
      const exported = await exportAttribute(attr, model, hierarchy)
      res.push(...exported.docs)
      for (const req of exported.required) {
        res.push(...(await exportType(req, processed, format === 'yaml', scope)))
      }
    }
  }
  const unique = Array.from(new Map([...res, ...associations.values()].map((doc) => [doc._id, doc])).values())
  const clear = unique.map(strip)
  if (format === 'json') return JSON.stringify(clear)
  return exportAuthoringModel(clear, 'card', getAuthoringCatalog(model))
}

function strip<T extends Doc> (doc: T): Omit<T, 'modifiedBy' | 'modifiedOn' | 'createdBy' | 'createdOn'> {
  const portable = ['card:class:MasterTag', 'card:class:Tag', 'process:class:Process'].includes(doc._class)
    ? stripDefinitionPackageInfo(doc)
    : doc
  const { modifiedBy, modifiedOn, createdBy, createdOn, ...rest } = portable
  return rest
}

async function exportAttribute (
  attr: AnyAttribute,
  m: ModelDb,
  h: Hierarchy
): Promise<{
  docs: Doc[]
  required: Array<Ref<Class<Doc>>>
}> {
  const client = getClient()
  const docs: Doc[] = []
  const required: Array<Ref<Class<Doc>>> = []
  docs.push(attr)

  docs.push(...m.findAllSync(core.class.AttributePermission, { attribute: attr._id }))
  if (attr.type._class === core.class.TypeIdentifier) {
    const of = (attr.type as TypeIdentifier).of
    const seq = of === undefined ? undefined : await client.findOne(core.class.Sequence, { _id: of })
    if (seq !== undefined) {
      const exportedSequence = { ...seq, sequence: 0 }
      docs.push(exportedSequence)
    }
  }
  if (attr.type._class === core.class.EnumOf) {
    const of = (attr.type as EnumOf).of
    const val = m.findObject(of)
    if (val !== undefined) docs.push(val)
  }
  if (attr.type._class === core.class.RefTo) {
    const type = attr.type as RefTo<Doc>
    for (const clazz of [type.to, ...getReferenceFilterClasses(type)]) {
      if (h.isDerived(clazz, card.class.Card)) required.push(clazz)
    }
  }
  if (attr.type._class === core.class.ArrOf) {
    const of = (attr.type as ArrOf<Doc>).of
    if (of._class === core.class.RefTo) {
      const type = of as RefTo<Doc>
      for (const clazz of [type.to, ...getReferenceFilterClasses(type)]) {
        if (h.isDerived(clazz, card.class.Card)) required.push(clazz)
      }
    }
    if (of._class === core.class.EnumOf) {
      const val = m.findObject((of as EnumOf).of)
      if (val !== undefined) docs.push(val)
    }
  }
  return { docs, required }
}

async function exportType (
  _id: Ref<Class<Doc>>,
  processed: Set<Ref<Doc>>,
  preserveIcon: boolean,
  scope?: ReadonlySet<Ref<Class<Doc>>>
): Promise<Doc[]> {
  if (processed.has(_id) || (scope !== undefined && !scope.has(_id))) return []
  processed.add(_id)
  const res: Doc[] = []
  const required: Array<Ref<Class<Doc>>> = []
  const client = getClient()
  const m = client.getModel()
  const h = client.getHierarchy()
  const type = m.findObject(_id)
  if (type === undefined) return res

  const parent = h.getClass(_id).extends
  if (parent !== undefined && h.isDerived(parent, card.class.Card) && parent !== card.class.Card) {
    if (!processed.has(parent)) {
      res.push(...(await exportType(parent, processed, preserveIcon, scope)))
    }
  }

  res.push(...m.findAllSync(view.class.Viewlet, { attachTo: _id }))

  res.push(
    !preserveIcon &&
      type.icon === view.ids.IconWithEmoji &&
      typeof type.color === 'string' &&
      !isEmbeddedRasterImage(type.color)
      ? { ...type, icon: card.icon.Card }
      : type
  )

  res.push(...m.findAllSync(core.class.ClassPermission, { targetClass: _id }))
  if (type._class === card.class.MasterTag) {
    res.push(...m.findAllSync(chunter.class.DefaultDiscussion, { ofClass: _id }))
  }

  const attrs = h.getOwnAttributes(_id)
  for (const attr of attrs) {
    const at = await exportAttribute(attr[1], m, h)
    res.push(...at.docs)
    required.push(...at.required)
  }

  res.push(...m.findAllSync(card.class.Role, { types: _id }))

  const extensions = m.findAllSync(card.class.ExportExtension, {})
  for (const ext of extensions) {
    const f = await getResource(ext.func)
    const extRes = f(_id)
    res.push(...extRes.docs)
    required.push(...extRes.required)
  }

  for (const req of required) {
    res.push(...(await exportType(req, processed, preserveIcon, scope)))
  }
  return res
}
