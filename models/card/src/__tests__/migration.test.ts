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
import core, {
  type AnyAttribute,
  type Class,
  type Data,
  type DocumentUpdate,
  DOMAIN_MODEL_TX,
  generateId,
  type Hierarchy,
  type ModelDb,
  type Ref,
  type TxCUD,
  TxOperations,
  type TxResult
} from '@hcengineering/core'
import { type MigrationClient, type MigrationUpgradeClient } from '@hcengineering/model'
import view, { type Viewlet } from '@hcengineering/view'
import {
  addCardTitleSorting,
  addEffectiveVersioning,
  addRelationshipTableNoRelationsViewOption,
  addShowAllVersionsViewOption,
  makeConfigSortable,
  migrateViewlets,
  removeDanglingViewletTxes,
  removeVariantViewlets
} from '../migration'
import { isModelViewlet, systemTypeViewletId } from '../viewlets'

jest.mock('..', () => jest.requireActual('@hcengineering/card'))

const workspaceViewletId = (): Viewlet['_id'] => generateId()
const modelViewletId = systemTypeViewletId(card.types.File, 'Table')

describe('isModelViewlet', () => {
  it('matches only the ids the model assigns', () => {
    const systemType: Pick<Viewlet, '_id' | 'attachTo'> = { _id: modelViewletId, attachTo: card.types.File }
    const generated: Pick<Viewlet, '_id' | 'attachTo'> = { _id: workspaceViewletId(), attachTo: card.types.File }
    const imported: Pick<Viewlet, '_id' | 'attachTo'> = {
      _id: 'imported-viewlet' as Viewlet['_id'],
      attachTo: card.types.File
    }
    // The id of another type's viewlet does not make a viewlet a model one.
    const foreign: Pick<Viewlet, '_id' | 'attachTo'> = { _id: modelViewletId, attachTo: card.types.Document }

    expect(isModelViewlet(systemType)).toBe(true)
    expect(isModelViewlet(generated)).toBe(false)
    expect(isModelViewlet(imported)).toBe(false)
    expect(isModelViewlet(foreign)).toBe(false)
  })
})

describe('upgrade steps leave model viewlets alone', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['makeConfigSortable', makeConfigSortable],
    ['removeVariantViewlets', removeVariantViewlets],
    ['addShowAllVersionsViewOption', addShowAllVersionsViewOption],
    ['addEffectiveVersioning', addEffectiveVersioning],
    ['addRelationshipTableNoRelationsViewOption', addRelationshipTableNoRelationsViewOption]
  ])('%s writes only to the workspace viewlet', async (_name, step) => {
    const modelViewlet: Partial<Viewlet> = { _id: modelViewletId, attachTo: card.types.File, config: [] }
    // Not a generated id, the way an imported viewlet may come.
    const workspaceViewlet: Partial<Viewlet> = {
      _id: 'imported-viewlet' as Viewlet['_id'],
      attachTo: card.types.File,
      config: []
    }
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue([card.class.Card]) }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockImplementation(async (_class: Viewlet['_class'] | MasterTag['_class']) =>
          _class === view.class.Viewlet ? [modelViewlet, workspaceViewlet] : []
        ),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const update = jest.spyOn(TxOperations.prototype, 'update').mockResolvedValue(result)
    const remove = jest.spyOn(TxOperations.prototype, 'remove').mockResolvedValue(result)

    await step(client as MigrationUpgradeClient)

    const written = [...update.mock.calls, ...remove.mock.calls].map((call) => call[0])
    expect(written).toEqual([workspaceViewlet])
  })
})

describe('addCardTitleSorting', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('migrates string and object card columns while preserving custom columns and sorting', async () => {
    const masterTag: Partial<MasterTag> = { _id: 'test:class:MasterTag' as MasterTag['_id'] }
    const descendants = [card.class.Card, 'test:class:NestedCard' as MasterTag['_id']]
    const viewlet: Partial<Viewlet> = {
      _id: workspaceViewletId(),
      config: [
        '',
        { key: '', props: { shrink: true }, displayProps: { fixed: 'left' } },
        { key: '', sortingKey: '' },
        { key: '', presenter: card.component.CardTagsColored, label: card.string.Tags },
        { key: '', displayProps: { grow: true } },
        { key: '', sortingKey: 'modifiedOn' },
        'modifiedOn'
      ]
    }
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue(descendants) }
    const findAll = jest.fn().mockResolvedValueOnce([masterTag]).mockResolvedValueOnce([viewlet])
    const client: Partial<MigrationUpgradeClient> = {
      findAll,
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const update = jest.spyOn(TxOperations.prototype, 'update').mockResolvedValue(result)

    await addCardTitleSorting(client as MigrationUpgradeClient)

    expect(findAll).toHaveBeenNthCalledWith(2, view.class.Viewlet, {
      attachTo: { $in: [masterTag._id, ...descendants, card.class.Card] },
      descriptor: { $in: [view.viewlet.Table, view.viewlet.RelationshipTable] }
    })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(viewlet, {
      config: [
        { key: '', sortingKey: 'title' },
        { key: '', props: { shrink: true }, displayProps: { fixed: 'left' }, sortingKey: 'title' },
        { key: '', sortingKey: 'title' },
        ...viewlet.config!.slice(3)
      ]
    })
  })

  it('does not write when title sorting is already configured or no card column exists', async () => {
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue([card.class.Card]) }
    const configured: Partial<Viewlet> = {
      _id: workspaceViewletId(),
      config: [{ key: '', sortingKey: 'title' }, 'modifiedOn']
    }
    const withoutCardColumn: Partial<Viewlet> = { _id: workspaceViewletId(), config: ['title', 'modifiedOn'] }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([configured, withoutCardColumn]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const update = jest.spyOn(TxOperations.prototype, 'update').mockResolvedValue(result)

    await addCardTitleSorting(client as MigrationUpgradeClient)

    expect(update).not.toHaveBeenCalled()
  })

  it('leaves a viewlet defined by the model alone', async () => {
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue([card.class.Card]) }
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      attachTo: card.types.File,
      config: ['', 'modifiedOn']
    }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([modelViewlet]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const update = jest.spyOn(TxOperations.prototype, 'update').mockResolvedValue(result)

    await addCardTitleSorting(client as MigrationUpgradeClient)

    expect(update).not.toHaveBeenCalled()
  })

  it('preserves column count, order and custom settings on repeated runs', async () => {
    const config: Viewlet['config'] = [
      '',
      '_class',
      { key: '', presenter: card.component.CardTagsColored, label: card.string.Tags },
      'modifiedOn',
      'customPreconditions',
      { key: 'customApprovers', displayProps: { optional: true }, props: { readonly: true } },
      '$associations.steps_b',
      'version',
      '$associations.steps_b.customOrder'
    ]
    const originalConfig = structuredClone(config)
    const viewlet: Partial<Viewlet> = { _id: workspaceViewletId(), config }
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue([card.class.Card]) }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockImplementation(async (_class: Viewlet['_class'] | MasterTag['_class']) =>
          _class === card.class.MasterTag ? [] : [viewlet]
        ),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const update = jest.spyOn(TxOperations.prototype, 'update').mockResolvedValue(result)

    await addCardTitleSorting(client as MigrationUpgradeClient)

    const operations = update.mock.calls[0][1]
    const migrated = (operations as DocumentUpdate<Viewlet>).config
    expect(migrated).toEqual([{ key: '', sortingKey: 'title' }, ...originalConfig.slice(1)])
    expect(migrated).toHaveLength(originalConfig.length)
    expect(config).toEqual(originalConfig)

    viewlet.config = migrated
    update.mockClear()
    await addCardTitleSorting(client as MigrationUpgradeClient)

    expect(update).not.toHaveBeenCalled()
  })
})

describe('migrateViewlets', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([view.viewlet.Table, view.viewlet.List])(
    'does not append an attribute already configured as a string or object in %s',
    async (descriptor) => {
      const masterTag: Partial<MasterTag> = { _id: 'test:class:MasterTag' as MasterTag['_id'] }
      const base: Partial<Viewlet> = {
        descriptor,
        config: [
          { key: '', sortingKey: 'title' },
          { key: '', presenter: card.component.CardTagsColored, label: card.string.Tags },
          { key: '', displayProps: { grow: true } },
          'customPreconditions',
          { key: 'customApprovers', displayProps: { optional: true } },
          'modifiedOn'
        ]
      }
      const originalConfig = structuredClone(base.config)
      const existing: Partial<Viewlet> = { _id: workspaceViewletId(), attachTo: masterTag._id, descriptor }
      const attributes = new Map<string, AnyAttribute>()
      for (const name of ['customPreconditions', 'customApprovers', 'customNewField']) {
        const attribute: Partial<AnyAttribute> = { name }
        attributes.set(name, attribute as AnyAttribute)
      }
      const hierarchy: Partial<Hierarchy> = { getOwnAttributes: () => attributes }
      const findAll = jest
        .fn()
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([existing])
      const client: Partial<MigrationUpgradeClient> = {
        findAll,
        getHierarchy: () => hierarchy as Hierarchy
      }
      const create = jest.spyOn(TxOperations.prototype, 'createDoc').mockResolvedValue('test:viewlet' as Viewlet['_id'])
      const update = jest.spyOn(TxOperations.prototype, 'diffUpdate').mockResolvedValue(existing as Viewlet)
      const expectedConfig = [...base.config!]
      expectedConfig.splice(descriptor === view.viewlet.List ? 3 : expectedConfig.length, 0, 'customNewField')

      await migrateViewlets(client as MigrationUpgradeClient)

      expect(create).toHaveBeenCalledTimes(1)
      const created = create.mock.calls[0][2]
      expect((created as Data<Viewlet>).config).toEqual(expectedConfig)
      expect(create).toHaveBeenCalledWith(
        view.class.Viewlet,
        core.space.Model,
        expect.objectContaining({
          attachTo: masterTag._id,
          config: expectedConfig
        })
      )
      existing.config = (created as Data<Viewlet>).config

      await migrateViewlets(client as MigrationUpgradeClient)

      expect(create).toHaveBeenCalledTimes(1)
      expect(update).toHaveBeenCalledTimes(1)
      const updated = update.mock.calls[0][1]
      expect((updated as Data<Viewlet>).config).toEqual(expectedConfig)
      expect(base.config).toEqual(originalConfig)
    }
  )

  it('neither updates nor duplicates a viewlet defined by the model', async () => {
    const masterTag: Partial<MasterTag> = { _id: card.types.File }
    const base: Partial<Viewlet> = { descriptor: view.viewlet.Table, config: [{ key: '', sortingKey: 'title' }] }
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table,
      config: [{ key: '', sortingKey: 'title', props: { shrink: true } }]
    }
    const hierarchy: Partial<Hierarchy> = { getOwnAttributes: () => new Map<string, AnyAttribute>() }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([modelViewlet]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const create = jest.spyOn(TxOperations.prototype, 'createDoc').mockResolvedValue('test:viewlet' as Viewlet['_id'])
    const update = jest.spyOn(TxOperations.prototype, 'diffUpdate').mockResolvedValue(modelViewlet as Viewlet)

    await migrateViewlets(client as MigrationUpgradeClient)

    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('updates the workspace copy when a type has both it and the model viewlet', async () => {
    const masterTag: Partial<MasterTag> = { _id: card.types.File }
    const base: Partial<Viewlet> = { descriptor: view.viewlet.Table, config: [{ key: '', sortingKey: 'title' }] }
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table
    }
    const copy: Partial<Viewlet> = {
      _id: workspaceViewletId(),
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table
    }
    const hierarchy: Partial<Hierarchy> = { getOwnAttributes: () => new Map<string, AnyAttribute>() }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([modelViewlet, copy]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const create = jest.spyOn(TxOperations.prototype, 'createDoc').mockResolvedValue('test:viewlet' as Viewlet['_id'])
    const update = jest.spyOn(TxOperations.prototype, 'diffUpdate').mockResolvedValue(copy as Viewlet)

    await migrateViewlets(client as MigrationUpgradeClient)

    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0][0]).toBe(copy)
  })
})

describe('removeDanglingViewletTxes', () => {
  const viewletTx = (_class: Ref<Class<TxCUD<Viewlet>>>, objectId: Viewlet['_id']): TxCUD<Viewlet> => {
    const tx: Partial<TxCUD<Viewlet>> = { _id: generateId(), _class, objectId, objectClass: view.class.Viewlet }
    return tx as TxCUD<Viewlet>
  }

  const migrationClient = (
    txes: Array<TxCUD<Viewlet>>,
    inModel: Array<Viewlet['_id']>
  ): { client: MigrationClient, deleteMany: jest.Mock } => {
    const model: Partial<ModelDb> = {
      findObject: jest.fn().mockImplementation((_id: Viewlet['_id']) => (inModel.includes(_id) ? {} : undefined))
    }
    const deleteMany = jest.fn().mockResolvedValue(undefined)
    const client: Partial<MigrationClient> = {
      find: jest.fn().mockResolvedValue(txes),
      deleteMany,
      model: model as ModelDb
    }
    return { client: client as MigrationClient, deleteMany }
  }

  it('removes only the txes that match no viewlet', async () => {
    const created = workspaceViewletId()
    const removed = workspaceViewletId()
    const danglingUpdate = viewletTx(core.class.TxUpdateDoc, workspaceViewletId())
    const danglingRemove = viewletTx(core.class.TxRemoveDoc, workspaceViewletId())
    const txes = [
      danglingUpdate,
      danglingRemove,
      // The model defines the viewlet.
      viewletTx(core.class.TxUpdateDoc, modelViewletId),
      // The workspace created the viewlet.
      viewletTx(core.class.TxCreateDoc, created),
      viewletTx(core.class.TxUpdateDoc, created),
      // The workspace created and removed the viewlet, so the model has no such document.
      viewletTx(core.class.TxCreateDoc, removed),
      viewletTx(core.class.TxUpdateDoc, removed),
      viewletTx(core.class.TxRemoveDoc, removed)
    ]
    const { client, deleteMany } = migrationClient(txes, [modelViewletId, created])

    await removeDanglingViewletTxes(client)

    expect(client.find).toHaveBeenCalledWith(DOMAIN_MODEL_TX, { objectClass: view.class.Viewlet })
    expect(deleteMany).toHaveBeenCalledTimes(1)
    expect(deleteMany).toHaveBeenCalledWith(DOMAIN_MODEL_TX, {
      _id: { $in: [danglingUpdate._id, danglingRemove._id] }
    })
  })

  it('removes a large number of txes in batches', async () => {
    const txes = Array.from({ length: 1201 }, () => viewletTx(core.class.TxUpdateDoc, workspaceViewletId()))
    const { client, deleteMany } = migrationClient(txes, [])

    await removeDanglingViewletTxes(client)

    const batches: Array<Array<TxCUD<Viewlet>['_id']>> = deleteMany.mock.calls.map((call) => call[1]._id.$in)
    expect(batches.map((batch) => batch.length)).toEqual([500, 500, 201])
    expect(batches.flat()).toEqual(txes.map((tx) => tx._id))
  })

  it('does not write when nothing dangles', async () => {
    const created = workspaceViewletId()
    const txes = [
      viewletTx(core.class.TxUpdateDoc, modelViewletId),
      viewletTx(core.class.TxCreateDoc, created),
      viewletTx(core.class.TxUpdateDoc, created)
    ]
    const { client, deleteMany } = migrationClient(txes, [modelViewletId, created])

    await removeDanglingViewletTxes(client)

    expect(deleteMany).not.toHaveBeenCalled()
  })
})
