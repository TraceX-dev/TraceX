<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
-->
<script lang="ts">
  import contact, { PermissionsStore } from '@hcengineering/contact'
  import core, {
    AnyAttribute,
    Association,
    AssociationQuery,
    Class,
    Doc,
    DocumentQuery,
    FindOptions,
    Lookup,
    Ref,
    Relation,
    SortingOrder,
    SortingQuery,
    TxOperations,
    TypedSpace,
    WithLookup,
    getObjectValue,
    mergeQueries
  } from '@hcengineering/core'
  import { getResource } from '@hcengineering/platform'
  import { createQuery, getClient, reduceCalls, updateAttribute } from '@hcengineering/presentation'
  import ui, {
    Button,
    Label,
    Loading,
    eventToHTMLElement,
    lazyObserver,
    resizeObserver,
    showPopup
  } from '@hcengineering/ui'
  import { AttributeModel, BuildModelKey, BuildModelOptions, ViewOptionModel, ViewOptions } from '@hcengineering/view'
  import { deepEqual } from 'fast-equals'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { Readable } from 'svelte/store'
  import { showMenu } from '../actions'
  import { canChangeAttribute } from '../permissions'
  import view from '../plugin'
  import { getTableSortKeys, sortAssociationRows } from '../table-sorting'
  import { ViewletContextStore, viewletContextStore } from '../viewletContextStore'
  import {
    buildConfigAssociation,
    buildConfigLookup,
    buildModel,
    getAttributeValue,
    isViewAttributeVisible,
    parseRelationAttributeKey,
    restrictionStore
  } from '../utils'
  import { getResultOptions, getResultQuery } from '../viewOptions'
  import IconUpDown from './icons/UpDown.svelte'
  import RelationsSelectorPopup from './RelationsSelectorPopup.svelte'

  import { isObjectAttributeReadonly } from '../readonly'

  export let _class: Ref<Class<Doc>>
  export let query: DocumentQuery<Doc>
  export let highlightRows: boolean = false
  export let hiddenHeader: boolean = false
  export let options: FindOptions<Doc> | undefined = undefined
  // svelte-ignore unused-export-let
  export let baseMenuClass: Ref<Class<Doc>> | undefined = undefined
  export let config: Array<BuildModelKey | string>
  export let tableId: string | undefined = undefined
  export let readonly = false
  export let showFooter = false
  export let viewOptionsConfig: ViewOptionModel[] | undefined = undefined
  export let viewOptions: ViewOptions | undefined = undefined

  export let totalQuery: DocumentQuery<Doc> | undefined = undefined

  export let prefferedSorting: string = 'modifiedOn'

  export let limit = 200

  const assoc = '$associations'

  const client = getClient()
  const hierarchy = client.getHierarchy()

  $: effectiveConfig = config.filter((c) => !(typeof c === 'string' ? c : c.key).startsWith('$relation.'))

  let lookup = buildConfigLookup(hierarchy, _class, config, options?.lookup)
  let associations = buildConfigAssociation(config)

  $: lookup = buildConfigLookup(hierarchy, _class, effectiveConfig, options?.lookup)
  $: associations = buildConfigAssociation(effectiveConfig)

  let _sortKey = prefferedSorting
  let sortOrder = SortingOrder.Descending
  let userSorting = false
  $: if (!userSorting && !viewOptions?.orderBy?.[0]) {
    _sortKey = prefferedSorting
  }

  $: if (viewOptions?.orderBy?.[0]) {
    _sortKey = viewOptions.orderBy[0]
    sortOrder = viewOptions.orderBy[1]
  }

  let loading = 0

  let objects: Doc[] = []
  let gtotal: number = 0
  let total: number = 0
  let objectsRecieved = false

  let rowLimit = 1

  const oldClass = _class
  $: if (oldClass !== _class) {
    rowLimit = 1 // delayed show
  }

  const q = createQuery()

  const dispatch = createEventDispatcher()

  let resultOptions = options
  let resultQuery: DocumentQuery<Doc> = query

  $: sortedAttribute = model?.find((attribute) => getTableSortKeys(attribute.sortingKey)[0] === _sortKey)
  $: sortKeys = getTableSortKeys(
    sortedAttribute?.sortingKey ?? (_sortKey.startsWith(`${assoc}.`) ? prefferedSorting : _sortKey)
  )
  $: associationSortKeys = sortKeys.some((key) => key.startsWith(`${assoc}.`)) ? sortKeys : []
  $: sortingFunction = effectiveConfig.find(
    (column): column is BuildModelKey => typeof column !== 'string' && column.key === sortedAttribute?.key
  )?.sortingFunction
  $: querySort = getSort(
    associationSortKeys.length > 0 ? getTableSortKeys(prefferedSorting) : sortKeys,
    associationSortKeys.length > 0 ? SortingOrder.Descending : sortOrder,
    resultOptions?.sort
  )
  $: queryLimit = associationSortKeys.length > 0 ? undefined : (resultOptions?.limit ?? limit)

  function getSort (keys: string[], order: SortingOrder, baseSort: SortingQuery<Doc> | undefined): SortingQuery<Doc> {
    const sort: SortingQuery<Doc> = Object.fromEntries(keys.map((key) => [key, order]))
    for (const [key, value] of Object.entries(baseSort ?? {})) {
      if (!(key in sort)) sort[key] = value
    }
    return sort
  }

  const update = reduceCalls(async function (
    _class: Ref<Class<Doc>>,
    query: DocumentQuery<Doc>,
    sort: SortingQuery<Doc>,
    lookup: Lookup<Doc>,
    associations: AssociationQuery[] | undefined,
    limit: number | undefined,
    options: FindOptions<Doc> | undefined,
    viewOptionsConfig: ViewOptionModel[] | undefined,
    viewOptions: ViewOptions | undefined
  ) {
    const p = await getResultQuery(hierarchy, query, viewOptionsConfig, viewOptions)
    resultQuery = mergeQueries(p, query)
    dispatch('source', { query: resultQuery, options: { ...options, sort, lookup, associations } })
    loading += q.query(
      _class,
      resultQuery,
      (result) => {
        objects = result
        objectsRecieved = true
        loading = 0
      },
      { ...options, limit, sort, lookup, associations, total: false }
    )
      ? 1
      : 0
  })
  $: void update(
    _class,
    query,
    querySort,
    lookup,
    associations,
    queryLimit,
    resultOptions,
    viewOptionsConfig,
    viewOptions
  )

  $: void getResultOptions(options, viewOptionsConfig, viewOptions).then((p) => {
    resultOptions = p
  })

  $: dispatch('content', pageObjects)

  const qSlow = createQuery()
  $: qSlow.query(
    _class,
    resultQuery,
    (result) => {
      total = result.total
      if (totalQuery === undefined) {
        gtotal = total
      }
    },
    { limit: 1, ...resultOptions, sort: querySort, lookup, associations, total: true }
  )

  const totalQueryQ = createQuery()
  $: if (totalQuery !== undefined) {
    totalQueryQ.query(
      _class,
      totalQuery,
      (result) => {
        gtotal = result.total === -1 ? 0 : result.total
      },
      {
        ...resultOptions,
        lookup,
        limit: 1,
        total: true
      }
    )
  } else {
    gtotal = total
  }

  function changeSorting (sortingKey: string | string[]): void {
    const key = getTableSortKeys(sortingKey)[0]
    if (key === undefined) {
      return
    }
    userSorting = true
    if (key !== _sortKey) {
      _sortKey = key
      sortOrder = SortingOrder.Ascending
    } else {
      sortOrder = sortOrder === SortingOrder.Ascending ? SortingOrder.Descending : SortingOrder.Ascending
    }
    dispatch('sort', { key: _sortKey, order: sortOrder })
  }

  function getCellTarget (attribute: AttributeModel, object: Doc): Doc | undefined {
    if (parseRelationAttributeKey(attribute.key) !== undefined) {
      return (object as WithLookup<Doc>).$relation
    }
    return object
  }

  const joinProps = (attribute: AttributeModel, object: Doc, readonly: boolean) => {
    const target = getCellTarget(attribute, object)
    const effectiveReadonly =
      target === undefined ||
      readonly ||
      isObjectAttributeReadonly(target, attribute, client.getHierarchy()) ||
      (attribute?.attribute?.readonly ?? false)
    const readonlyParams = effectiveReadonly
      ? {
          readonly: true,
          editable: false,
          disabled: true,
          onChange: undefined
        }
      : {
          readonly: false,
          editable: true
        }
    if (attribute.collectionAttr || attribute.attribute?.type?._class === core.class.TypeIdentifier) {
      return { object: target ?? object, ...attribute.props, ...readonlyParams }
    }
    if (attribute.attribute?.type._class === core.class.EnumOf) {
      return { ...attribute.props, type: attribute.attribute.type, ...readonlyParams }
    }
    return { ...attribute.props, space: (target ?? object).space, ...readonlyParams }
  }

  function getValue (attribute: AttributeModel, object: Doc): any {
    return getAttributeValue(attribute, object, client.getHierarchy())
  }

  function showContextMenu (ev: MouseEvent, object: Doc | undefined): void {
    if (object === undefined) return
    showMenu(ev, { object })
  }

  function onChange (
    value: any,
    doc: Doc,
    key: string,
    attribute: AnyAttribute,
    castRequest: AttributeModel['castRequest']
  ): void {
    if (
      readonly ||
      $restrictionStore.readonly ||
      isObjectAttributeReadonly(doc, { key, attribute, castRequest }, client.getHierarchy()) ||
      attribute.readonly === true
    ) {
      return
    }
    updateAttribute(client, doc, _class, { key, attr: attribute }, value)
  }

  function getOnChange (doc: Doc, attribute: AttributeModel) {
    const attr = attribute.attribute
    if (readonly || $restrictionStore.readonly) {
      return
    }
    if (attr === undefined) return
    if (attribute.collectionAttr) return
    if (attribute?.attribute?.readonly === true) return

    const relAttr = parseRelationAttributeKey(attribute.key)
    if (relAttr !== undefined) {
      const relation: Relation | undefined = (doc as WithLookup<Doc>).$relation
      if (relation === undefined) return
      if (!canChangeAttr(relation, attr, $permissionsStore)) return
      return (value: any) => {
        if (readonly || $restrictionStore.readonly || attr.readonly === true) return
        void updateAttribute(client, relation, relation._class, { key: relAttr.attrName, attr }, value)
      }
    }

    if (isObjectAttributeReadonly(doc, attribute, client.getHierarchy())) {
      return
    }
    if (attribute.isLookup) return
    const key = attribute.castRequest ? attribute.key.substring(attribute.castRequest.length + 1) : attribute.key
    return (value: any) => {
      onChange(value, doc, key, attr, attribute.castRequest)
    }
  }

  let width: number

  let isBuildingModel = true
  let model: AttributeModel[] | undefined
  let modelOptions: BuildModelOptions | undefined

  const updateModelOptions = reduceCalls(async function updateModelOptions (
    client: TxOperations,
    _class: Ref<Class<Doc>>,
    config: Array<string | BuildModelKey>,
    lookup?: Lookup<Doc>
  ): Promise<void> {
    const newModelOpts = { client, _class, keys: config, lookup }
    if (modelOptions == null || !deepEqual(modelOptions, newModelOpts)) {
      modelOptions = newModelOpts
      await build(modelOptions)
    }
  })
  $: void updateModelOptions(client, _class, effectiveConfig, lookup)

  async function build (modelOptions: BuildModelOptions): Promise<void> {
    isBuildingModel = true
    const res = await buildModel(modelOptions, true)
    res.sort((a, b) => {
      const indexA = a.key.startsWith(assoc) ? 1 : 0
      const indexB = b.key.startsWith(assoc) ? 1 : 0
      return indexA - indexB
    })
    model = res
    isBuildingModel = false
  }

  let permissionsStore: Readable<PermissionsStore> | undefined = undefined

  onMount(async () => {
    permissionsStore = await getResource(contact.store.Permissions)
  })

  function canChangeAttr (
    object: Doc,
    attr: AnyAttribute | undefined,
    permissionsStore: PermissionsStore | undefined
  ): boolean {
    if (permissionsStore === undefined) return true
    if (attr === undefined) return true
    return canChangeAttribute(attr, object.space as Ref<TypedSpace>, permissionsStore, object._class)
  }

  interface CellModel {
    attribute: AttributeModel
    rowSpan: number
    object: Doc | undefined
    parentObject: Doc | undefined
  }

  interface RowModel {
    cells: CellModel[]
  }

  interface WalkResult {
    rows: RowModel[]
    rowCount: number
  }

  interface AssociationSorting {
    keys: string[]
    order: SortingOrder
  }

  function getView (objects: Doc[], model: AttributeModel[] | undefined, sorting: AssociationSorting): RowModel[] {
    if (model === undefined) return []
    const res: RowModel[] = []
    for (const obj of objects) {
      res.push(...walk(obj, model, sorting).rows)
    }
    return res
  }

  function hasMissingRelations (doc: Doc, model: AttributeModel[], associationId?: string): boolean {
    const associations = getAssociations(model, associationId)
    for (const relationKey of associations) {
      const key = associationId ? relationKey.substring(associationId.length + 1) : relationKey
      const relationDocs = getObjectValue(key, doc)
      if (!Array.isArray(relationDocs) || relationDocs.length === 0) return true
      if (relationDocs.some((relationDoc) => hasMissingRelations(relationDoc as Doc, model, relationKey))) {
        return true
      }
    }
    return false
  }

  function filterObjectsWithMissingRelations (objects: Doc[], model: AttributeModel[] | undefined): Doc[] {
    if (model === undefined) return objects
    return objects.filter((object) => hasMissingRelations(object, model))
  }

  $: onlyCardsWithoutRelations = viewOptions?.showOnlyCardsWithoutRelations === true
  $: sortedObjects =
    associationSortKeys.length > 0
      ? sortAssociationRows(objects, associationSortKeys, sortOrder)
      : sortingFunction !== undefined
        ? [...objects].sort((a, b) => -sortOrder * sortingFunction(a, b))
        : objects
  $: pageObjects = sortedObjects.slice(0, resultOptions?.limit ?? limit)
  $: displayedObjects = onlyCardsWithoutRelations ? filterObjectsWithMissingRelations(pageObjects, model) : pageObjects
  $: shouldShowDisplayedCount =
    displayedObjects.length > 0 && (total !== gtotal || pageObjects.length < total || onlyCardsWithoutRelations)
  $: viewModel = getView(displayedObjects, model, { keys: associationSortKeys, order: sortOrder })

  function getOwnAttributes (model: AttributeModel[], associationId?: string): AttributeModel[] {
    return model.filter((attr) => {
      if (associationId) return attr.key.startsWith(associationId) && !attr.key.startsWith(`${associationId}.${assoc}`)
      return !attr.key.startsWith(assoc)
    })
  }

  function createLeafResult (doc: Doc | undefined, attrs: AttributeModel[], parent: Doc | undefined): WalkResult {
    return {
      rowCount: 1,
      rows: [
        {
          cells: attrs.map((a) => ({
            attribute: a,
            rowSpan: 1,
            object: doc,
            parentObject: parent
          }))
        }
      ]
    }
  }

  function processBranches (
    doc: Doc | undefined,
    model: AttributeModel[],
    associations: string[],
    sorting: AssociationSorting,
    associationId?: string
  ): Map<string, WalkResult[]> {
    const branchesByRelation = new Map<string, WalkResult[]>()

    for (const relKey of associations) {
      const relationBranches: WalkResult[] = []

      if (doc !== undefined) {
        const key = associationId ? relKey.substring(associationId.length + 1) : relKey
        const relDocs: Doc[] | undefined = getObjectValue(key, doc)
        if (relDocs !== undefined && relDocs.length > 0) {
          const prefix = `${relKey}.`
          const keys = sorting.keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
          const children = keys.length > 0 ? sortAssociationRows(relDocs, keys, sorting.order) : relDocs
          for (const child of children) {
            relationBranches.push(walk(child, model, sorting, relKey, doc))
          }
        } else {
          relationBranches.push(walk(undefined, model, sorting, relKey, doc))
        }
      } else {
        relationBranches.push(walk(undefined, model, sorting, relKey, doc))
      }

      branchesByRelation.set(relKey, relationBranches)
    }

    return branchesByRelation
  }

  function distributeExtraRows (totalRows: number, existingRows: number): number[] {
    const diff = totalRows - existingRows
    const extraPerRow = new Array(existingRows).fill(0)

    if (diff <= 0) return extraPerRow

    const base = Math.floor(diff / existingRows)
    let remainder = diff % existingRows

    for (let i = 0; i < existingRows; i++) {
      extraPerRow[i] = base + (remainder > 0 ? 1 : 0)
      if (remainder > 0) remainder--
    }

    return extraPerRow
  }

  function mergeRows (
    doc: Doc | undefined,
    ownAttrs: AttributeModel[],
    branchesByRelation: Map<string, WalkResult[]>,
    parentObject: Doc | undefined
  ): WalkResult {
    let maxRows = 0
    const relationRowCounts = new Map<string, number>()
    const relationExtraRows = new Map<string, number[]>()

    for (const [relKey, branches] of branchesByRelation) {
      const count = branches.reduce((s, b) => s + b.rowCount, 0)
      relationRowCounts.set(relKey, count)
      maxRows = Math.max(maxRows, count)
    }

    for (const [relKey, branches] of branchesByRelation) {
      const count = relationRowCounts.get(relKey) || 0
      const extraRows = distributeExtraRows(maxRows, count)
      relationExtraRows.set(relKey, extraRows)
    }

    const rows: RowModel[] = []

    for (let rowIdx = 0; rowIdx < maxRows; rowIdx++) {
      const cellMap = new Map<string, CellModel>()

      if (rowIdx === 0) {
        for (const attr of ownAttrs) {
          cellMap.set(attr.key, {
            attribute: attr,
            rowSpan: maxRows,
            object: doc,
            parentObject
          })
        }
      }

      for (const [relKey, branches] of branchesByRelation) {
        const allBranchRows = branches.flatMap((b) => b.rows)
        const extraRows = relationExtraRows.get(relKey) || []

        let accumulatedExtra = 0
        let branchRowIdx = -1

        for (let i = 0; i < allBranchRows.length; i++) {
          const rowSpan = 1 + (extraRows[i] || 0)
          if (rowIdx >= accumulatedExtra && rowIdx < accumulatedExtra + rowSpan) {
            branchRowIdx = i
            break
          }
          accumulatedExtra += rowSpan
        }

        if (branchRowIdx >= 0) {
          const branchRow = allBranchRows[branchRowIdx]

          let correctAccumulated = 0
          for (let i = 0; i < branchRowIdx; i++) {
            correctAccumulated += 1 + (extraRows[i] || 0)
          }
          const isFirst = rowIdx === correctAccumulated

          if (isFirst) {
            for (const cell of branchRow.cells) {
              const additionalSpan = extraRows[branchRowIdx] || 0
              cellMap.set(cell.attribute.key, {
                ...cell,
                rowSpan: cell.rowSpan + additionalSpan
              })
            }
          }
        }
      }

      rows.push({
        cells: Array.from(cellMap.values())
      })
    }

    return {
      rowCount: maxRows,
      rows
    }
  }

  function isAssociationKey (key: string): boolean {
    // A valid association key ends with `$associations.{assocId}_{direction}`
    // Sub-field keys like `$associations.assocId_b.fieldName` should NOT be treated as associations
    const parts = key.split('.')
    // Find the last $associations segment
    let lastAssocIdx = -1
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === '$associations') {
        lastAssocIdx = i
      }
    }
    if (lastAssocIdx === -1) return false
    // The association identifier should be right after the last $associations
    // and there should be no additional parts after it
    return lastAssocIdx + 1 === parts.length - 1
  }

  function getAssociations (model: AttributeModel[], associationId?: string): string[] {
    return model
      .filter((p) => {
        if (!isAssociationKey(p.key)) return false
        if (associationId) {
          return (
            p.key.startsWith(`${associationId}.${assoc}`) &&
            p.key.split(assoc).filter((p) => p.length).length ===
              associationId.split(assoc).filter((p) => p.length).length + 1
          )
        } else {
          return p.key.startsWith(assoc) && p.key.split(assoc).filter((p) => p.length).length === 1
        }
      })
      .map((p) => p.key)
  }

  function walk (
    doc: Doc | undefined,
    model: AttributeModel[],
    sorting: AssociationSorting,
    associationId?: string,
    parent?: Doc
  ): WalkResult {
    const associations = getAssociations(model, associationId)
    const ownAttrs = getOwnAttributes(model, associationId)

    if (associations.length === 0) {
      return createLeafResult(doc, ownAttrs, parent)
    }

    const branchesByRelation = processBranches(doc, model, associations, sorting, associationId)

    if (branchesByRelation.size === 0) {
      return createLeafResult(doc, ownAttrs, parent)
    }

    const res = mergeRows(doc, ownAttrs, branchesByRelation, parent)

    return res
  }

  function clickHandler (e: MouseEvent, cell: CellModel): void {
    if (cell.parentObject === undefined) return
    if (cell.object !== undefined && parseRelationAttributeKey(cell.attribute.key) !== undefined) return
    const parts = cell.attribute.key.split('$associations.')
    let association = parts.pop()
    if (association === undefined) return
    // Strip sub-field suffix if present (e.g., 'assocId_b.name' -> 'assocId_b')
    const dotIndex = association.indexOf('.')
    if (dotIndex !== -1) {
      association = association.substring(0, dotIndex)
    }
    const p = association.split('_')
    const associationId = p[0] as Ref<Association>
    const assoc = client.getModel().findObject(associationId)
    if (assoc === undefined) return
    if (assoc.automationOnly === true) return
    showPopup(
      RelationsSelectorPopup,
      {
        association,
        target: cell.parentObject
      },
      eventToHTMLElement(e)
    )
  }

  $: relationshipTableData =
    model !== undefined && viewModel.length > 0
      ? { viewModel, model, objects: displayedObjects, cardClass: _class }
      : undefined

  $: {
    viewletContextStore.update((cur) => {
      const contexts = cur.contexts
      const last = contexts[contexts.length - 1]
      if (last === undefined) return cur
      const updated =
        relationshipTableData !== undefined
          ? { ...last, relationshipTableData }
          : (() => {
              const rest = { ...last }
              delete rest.relationshipTableData
              return rest
            })()
      return new ViewletContextStore([...contexts.slice(0, -1), updated])
    })
  }

  onDestroy(() => {
    viewletContextStore.update((cur) => {
      const contexts = cur.contexts
      const last = contexts[contexts.length - 1]
      if (last?.relationshipTableData !== undefined) {
        const rest = { ...last }
        delete rest.relationshipTableData
        return new ViewletContextStore([...contexts.slice(0, -1), rest])
      }
      return cur
    })
  })
</script>

{#if !model || isBuildingModel}
  <Loading />
{:else}
  <table
    id={tableId}
    use:resizeObserver={(element) => {
      width = element.clientWidth
    }}
    class="antiTable"
    class:highlightRows
  >
    {#if !hiddenHeader}
      <thead class="scroller-thead">
        <tr class="scroller-thead__tr">
          {#each model as attribute, i}
            <th
              class:sortable={getTableSortKeys(attribute.sortingKey).length > 0}
              class:sorted={attribute === sortedAttribute}
              class:align-left={attribute.displayProps?.align === 'left'}
              class:align-center={attribute.displayProps?.align === 'center'}
              class:align-right={attribute.displayProps?.align === 'right'}
              class:first={i === 0}
              on:click={() => {
                changeSorting(attribute.sortingKey)
              }}
            >
              <div class="antiTable-cells">
                {#if attribute.label}
                  <Label label={attribute.label} />
                {/if}
                {#if attribute === sortedAttribute}
                  <div class="icon">
                    <IconUpDown size={'small'} descending={sortOrder === SortingOrder.Descending} />
                  </div>
                {/if}
              </div>
            </th>
          {/each}
        </tr>
      </thead>
    {/if}
    {#if viewModel.length > 0 || objectsRecieved}
      <tbody>
        {#each viewModel as r, row}
          <tr
            class="antiTable-body__row"
            use:lazyObserver={(val) => {
              if (val && row >= rowLimit) {
                rowLimit = row + 10
              }
            }}
          >
            {#if row < rowLimit}
              {#each r.cells as cell, i}
                <td
                  class:align-left={cell.attribute.displayProps?.align === 'left'}
                  class:align-center={cell.attribute.displayProps?.align === 'center'}
                  class:align-right={cell.attribute.displayProps?.align === 'right'}
                  rowspan={cell.rowSpan}
                  class:empty={cell.object === undefined}
                  class:first={i === 0}
                  class:cursor-pointer={cell.parentObject &&
                    !(cell.object !== undefined && parseRelationAttributeKey(cell.attribute.key) !== undefined)}
                  on:contextmenu={(e) => {
                    showContextMenu(e, cell.object)
                  }}
                  on:click={(e) => {
                    clickHandler(e, cell)
                  }}
                >
                  {#if cell.object}
                    {@const targetDoc = getCellTarget(cell.attribute, cell.object)}
                    {#if isViewAttributeVisible(cell.attribute, targetDoc, hierarchy, true)}
                      <svelte:component
                        this={cell.attribute.presenter}
                        value={getValue(cell.attribute, cell.object)}
                        onChange={getOnChange(cell.object, cell.attribute)}
                        label={cell.attribute.label}
                        attribute={cell.attribute.attribute}
                        {...joinProps(
                          cell.attribute,
                          cell.object,
                          readonly ||
                            $restrictionStore.readonly ||
                            targetDoc === undefined ||
                            !canChangeAttr(targetDoc, cell.attribute.attribute, $permissionsStore)
                        )}
                      />
                    {/if}
                  {/if}
                </td>
              {/each}
            {/if}
          </tr>
        {/each}
      </tbody>
    {/if}
  </table>
  {#if loading > 0}<Loading />{/if}
{/if}
{#if showFooter}
  <div class="space" />
  <div class="footer" style="width: {width}px;">
    <div class="content">
      <span class="select-text">
        <Label label={view.string.Total} params={{ total: gtotal }} />
      </span>

      {#if shouldShowDisplayedCount}
        <span class="select-text ml-2">
          <Label
            label={view.string.Shown}
            params={{
              total: onlyCardsWithoutRelations || pageObjects.length === total || total === gtotal ? -1 : total,
              len: displayedObjects.length
            }}
          />
        </span>
      {/if}

      {#if pageObjects.length > 0 && pageObjects.length < total}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <Button
          label={ui.string.ShowMore}
          kind={'ghost'}
          size={'small'}
          on:click={() => {
            limit = limit + 100
          }}
        />
      {/if}
    </div>
  </div>
{/if}

<style lang="scss">
  .space {
    flex-grow: 1;
    height: 100%;
  }

  td,
  th {
    border-right: 1px solid var(--theme-trans-color);

    &.first {
      border-left: 1px solid var(--theme-trans-color);
    }
  }

  .empty {
    background-color: var(--theme-link-button-hover);
  }

  .antiTable-body__row {
    border-bottom: 1px solid var(--theme-trans-color);
  }

  .footer {
    width: 100%;
    background-color: var(--theme-comp-header-color);
    display: flex;
    align-items: flex-end;
    height: 2.5rem;
    z-index: 2;
    position: sticky;
    bottom: 0;

    .content {
      display: flex;
      align-items: center;
      width: max-content;
      position: sticky;
      left: 0;
      height: 2.5rem;
    }
  }
</style>
