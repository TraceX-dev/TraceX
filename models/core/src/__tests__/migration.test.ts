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

import core, {
  ClassifierKind,
  DOMAIN_MODEL,
  DOMAIN_MODEL_TX,
  DOMAIN_RELATION,
  Hierarchy,
  ModelDb,
  type Association,
  type Data,
  type Doc,
  type Domain,
  type Ref,
  type TxCreateDoc,
  type TxRemoveDoc
} from '@hcengineering/core'
import { Builder, type MigrateUpdate, type MigrationClient, type MigrationDocumentQuery } from '@hcengineering/model'
import { getEmbeddedLabel } from '@hcengineering/platform'
import { createModel } from '../index'
import { migrateAssociationsToClasses } from '../migration'

function buildCoreHierarchyAndModel (): { hierarchy: Hierarchy, modelDb: ModelDb } {
  const builder = new Builder()
  createModel(builder)
  const txes = builder.getTxes()
  const hierarchy = new Hierarchy()
  const modelDb = new ModelDb(hierarchy)
  for (const tx of txes) {
    hierarchy.tx(tx)
  }
  for (const tx of txes) {
    void modelDb.tx(tx)
  }
  return { hierarchy, modelDb }
}

describe('Association model and migration', () => {
  it('registers TAssociation as a subclass of Class and TRelation in DOMAIN_RELATION', () => {
    const { hierarchy } = buildCoreHierarchyAndModel()

    expect(hierarchy.isDerived(core.class.Association, core.class.Class)).toBe(true)
    expect(hierarchy.getDomain(core.class.Association)).toBe(DOMAIN_MODEL)
    expect(hierarchy.isDerived(core.class.Relation, core.class.Doc)).toBe(true)
    expect(hierarchy.getDomain(core.class.Relation)).toBe(DOMAIN_RELATION)
  })

  it('migrates legacy Association txes and live Relation docs while skipping already migrated and deleted ones', async () => {
    const { hierarchy, modelDb } = buildCoreHierarchyAndModel()

    const legacyAssocId = 'assoc:legacy' as Ref<Association>
    const migratedAssocId = 'assoc:already-migrated' as Ref<Association>
    const deletedAssocId = 'assoc:deleted' as Ref<Association>

    // Legacy TxCreateDoc missing extends, kind, and label
    const legacyAttrs: Partial<Data<Association>> = {
      classA: core.class.Doc,
      classB: core.class.Doc,
      nameA: 'parent',
      nameB: 'children',
      type: '1:N'
    }
    const legacyTx: TxCreateDoc<Association> = {
      _id: 'tx:legacy' as Ref<TxCreateDoc<Association>>,
      _class: core.class.TxCreateDoc,
      space: core.space.Tx,
      objectId: legacyAssocId,
      objectClass: core.class.Association,
      objectSpace: core.space.Model,
      attributes: legacyAttrs as Data<Association>,
      modifiedOn: 1,
      modifiedBy: core.account.System
    }

    const customLabel = getEmbeddedLabel('Custom Relation')
    const alreadyMigratedTx: TxCreateDoc<Association> = {
      _id: 'tx:migrated' as Ref<TxCreateDoc<Association>>,
      _class: core.class.TxCreateDoc,
      space: core.space.Tx,
      objectId: migratedAssocId,
      objectClass: core.class.Association,
      objectSpace: core.space.Model,
      attributes: {
        classA: core.class.Doc,
        classB: core.class.Doc,
        nameA: 'from',
        nameB: 'to',
        type: 'N:N',
        extends: core.class.Relation,
        kind: ClassifierKind.CLASS,
        label: customLabel
      },
      modifiedOn: 2,
      modifiedBy: core.account.System
    }

    const deletedAttrs: Partial<Data<Association>> = {
      classA: core.class.Doc,
      classB: core.class.Doc,
      nameA: 'oldA',
      nameB: 'oldB',
      type: '1:1'
    }
    const deletedCreateTx: TxCreateDoc<Association> = {
      _id: 'tx:deleted' as Ref<TxCreateDoc<Association>>,
      _class: core.class.TxCreateDoc,
      space: core.space.Tx,
      objectId: deletedAssocId,
      objectClass: core.class.Association,
      objectSpace: core.space.Model,
      attributes: deletedAttrs as Data<Association>,
      modifiedOn: 3,
      modifiedBy: core.account.System
    }

    const deletedRemoveTx: TxRemoveDoc<Association> = {
      _id: 'tx:deleted-remove' as Ref<TxRemoveDoc<Association>>,
      _class: core.class.TxRemoveDoc,
      space: core.space.Tx,
      objectId: deletedAssocId,
      objectClass: core.class.Association,
      objectSpace: core.space.Model,
      modifiedOn: 4,
      modifiedBy: core.account.System
    }

    // Simulate loading existing DOMAIN_MODEL_TX before migration runs
    for (const tx of [legacyTx, alreadyMigratedTx, deletedCreateTx, deletedRemoveTx]) {
      hierarchy.tx(tx)
      await modelDb.tx(tx)
    }

    expect(hierarchy.isDerived(legacyAssocId, core.class.Relation)).toBe(false)

    const updateCalls: Array<{
      domain: Domain
      query: MigrationDocumentQuery<Doc>
      operations: MigrateUpdate<Doc>
    }> = []

    const mockClient: Partial<MigrationClient> = {
      hierarchy,
      model: modelDb,
      find: async <T extends Doc>(domain: Domain): Promise<T[]> => {
        if (domain === DOMAIN_MODEL_TX) {
          return [legacyTx, alreadyMigratedTx, deletedCreateTx] as unknown as T[]
        }
        return []
      },
      update: async <T extends Doc>(
        domain: Domain,
        query: MigrationDocumentQuery<T>,
        operations: MigrateUpdate<T>
      ): Promise<void> => {
        updateCalls.push({
          domain,
          query,
          operations: operations as MigrateUpdate<Doc>
        })
      }
    }

    await migrateAssociationsToClasses(mockClient as MigrationClient)

    // 1. Legacy and deleted create txes patched; already-migrated tx untouched
    const modelTxUpdates = updateCalls.filter((c) => c.domain === DOMAIN_MODEL_TX)
    expect(modelTxUpdates).toEqual([
      {
        domain: DOMAIN_MODEL_TX,
        query: { _id: legacyTx._id },
        operations: {
          attributes: {
            ...legacyAttrs,
            extends: core.class.Relation,
            kind: ClassifierKind.CLASS,
            label: core.string.Relation
          }
        }
      },
      {
        domain: DOMAIN_MODEL_TX,
        query: { _id: deletedCreateTx._id },
        operations: {
          attributes: {
            ...deletedAttrs,
            extends: core.class.Relation,
            kind: ClassifierKind.CLASS,
            label: core.string.Relation
          }
        }
      }
    ])

    // 2. In-memory hierarchy and modelDb updated immediately
    expect(hierarchy.isDerived(legacyAssocId, core.class.Relation)).toBe(true)
    expect(hierarchy.getDomain(legacyAssocId)).toBe(DOMAIN_RELATION)
    const migratedDoc = modelDb.findObject(legacyAssocId)
    expect(migratedDoc?.extends).toBe(core.class.Relation)
    expect(migratedDoc?.kind).toBe(ClassifierKind.CLASS)
    expect(migratedDoc?.label).toBe(core.string.Relation)

    // 3. Relations updated only for live associations, not deleted ones
    const relationUpdates = updateCalls.filter((c) => c.domain === DOMAIN_RELATION)
    expect(relationUpdates).toEqual([
      {
        domain: DOMAIN_RELATION,
        query: { _class: core.class.Relation, association: legacyAssocId },
        operations: { _class: legacyAssocId }
      },
      {
        domain: DOMAIN_RELATION,
        query: { _class: core.class.Relation, association: migratedAssocId },
        operations: { _class: migratedAssocId }
      }
    ])
  })
})
