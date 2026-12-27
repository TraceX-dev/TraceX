<!--
//
// Copyright © 2024 Hardcore Engineering Inc.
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
-->

<script lang="ts">
  import { deepEqual } from 'fast-equals'
  import { createEventDispatcher } from 'svelte'

  import documents, {
    Document,
    DocumentState,
    copyProjectDocuments,
    deleteProjectDrafts
  } from '@hcengineering/controlled-documents'
  import { Product, ProductVersion, ProductVersionState } from '@hcengineering/products'
  import core, {
    SortingOrder,
    generateId,
    type Association,
    type Data,
    type Doc,
    type DocumentQuery,
    type Ref
  } from '@hcengineering/core'
  import { Card, MessageBox, SpaceSelector, createQuery, getClient } from '@hcengineering/presentation'
  import { StyledTextBox } from '@hcengineering/text-editor-resources'
  import { DropdownLabelsIntl, EditBox, FocusHandler, Label, createFocusManager, showPopup } from '@hcengineering/ui'
  import {
    ObjectBox,
    buildRelationCandidatesQuery,
    commitPendingRelations,
    getRelationCandidatesClass
  } from '@hcengineering/view-resources'

  import {
    getProductVersionCardAssociation,
    getRelatedCard,
    isSingleVersionCard,
    type ProductVersionCardAssociation
  } from '../../change-control'
  import products from '../../plugin'
  import {
    getNextProductVersionNumber,
    getProductVersionScope,
    requireLatestParent,
    type ProductVersionSeverity
  } from '../../product-version'

  type Severity = ProductVersionSeverity
  type ProductVersionDraft = Omit<Data<ProductVersion>, 'parent' | 'name'>

  export let space: Ref<Product> | undefined

  const dispatch = createEventDispatcher()
  const client = getClient()
  const query = createQuery()
  const productQuery = createQuery()
  const manager = createFocusManager()

  const id: Ref<ProductVersion> = generateId()

  let object: Omit<Data<ProductVersion>, 'parent' | 'name'> = createDefaultObject()
  let excludedChangeControl: Array<Ref<Document>> = []

  let parent: ProductVersion | null | undefined
  let product: Product | undefined
  let severity: Severity = 'minor'
  let outdatedParent = false

  let changeControlCard: Ref<Doc> | undefined
  let changeControlCardQuery: DocumentQuery<Doc> = {}
  let previousChangeControlRelation: Ref<Association> | undefined
  let changeControlQueryRequest = 0
  let previousSpace = space

  $: if (space !== previousSpace) {
    previousSpace = space
    product = undefined
    object.changeControl = undefined
    changeControlCard = undefined
    outdatedParent = false
  }

  $: if (space !== undefined) {
    productQuery.query(products.class.Product, { _id: space }, (res) => {
      product = res[0]
    })
  } else {
    productQuery.unsubscribe()
    product = undefined
  }

  $: query.query(
    products.class.ProductVersion,
    {
      space
    },
    (res) => {
      parent = res[0] ?? null
      excludedChangeControl = res.map((p) => p.changeControl).filter((p) => p !== undefined)
    },
    {
      sort: {
        createdOn: SortingOrder.Descending
      }
    }
  )

  $: updateSeverity(parent, severity)
  $: changeControlAssociation = resolveChangeControlAssociation(product)
  $: void updateChangeControlCardOptions(changeControlAssociation)

  function resolveChangeControlAssociation (product: Product | undefined): ProductVersionCardAssociation | undefined {
    if (product?.changeControlRelation === undefined) return undefined
    return getProductVersionCardAssociation(client, product.changeControlRelation)
  }

  async function updateChangeControlCardOptions (association: ProductVersionCardAssociation | undefined): Promise<void> {
    const relation = association?.association._id
    if (relation !== previousChangeControlRelation) {
      previousChangeControlRelation = relation
      changeControlCard = undefined
    }

    const request = ++changeControlQueryRequest
    if (association === undefined) {
      changeControlCardQuery = {}
      return
    }

    try {
      const used = isSingleVersionCard(association)
        ? await client.findAll(core.class.Relation, { association: association.association._id })
        : []
      const query = await buildRelationCandidatesQuery(
        association.association,
        association.direction,
        used.map((it) => getRelatedCard(association, it))
      )
      if (request === changeControlQueryRequest) {
        changeControlCardQuery = query
      }
    } catch {
      if (request === changeControlQueryRequest) {
        changeControlCardQuery = {}
      }
    }
  }

  function updateSeverity (parent: ProductVersion | null | undefined, severity: Severity): void {
    const next = getNextProductVersionNumber(parent, severity)
    object.major = next.major
    object.minor = next.minor
    object.patch = next.patch
  }

  function formatProductVersion (object: ProductVersionDraft): string {
    return `${object.major}.${object.minor}.${object.patch}`
  }

  function formatProductVersionName (object: ProductVersionDraft): string {
    return `${formatProductVersion(object)}` + (object.codename != null ? ` ${object.codename}` : '')
  }

  async function handleOkAction (): Promise<boolean> {
    if (space === undefined || product === undefined) {
      return false
    }

    outdatedParent = false
    const ops = client.apply(getProductVersionScope(space))
    requireLatestParent(ops, space, parent)

    const version = {
      ...object,
      parent: parent?._id ?? products.ids.NoParentVersion,
      name: formatProductVersionName(object)
    }

    if (version.parent !== products.ids.NoParentVersion && version.parent !== undefined) {
      await ops.updateDoc(products.class.ProductVersion, space, version.parent, {
        readonly: true,
        state: ProductVersionState.Released
      })
    }

    await ops.createDoc(products.class.ProductVersion, space, version, id)
    await deleteProjectDrafts(ops, version.parent)
    await copyProjectDocuments(ops, version.parent, id)

    const changeControlRelations =
      changeControlAssociation !== undefined && changeControlCard !== undefined
        ? [
            {
              association: changeControlAssociation.association._id,
              direction: changeControlAssociation.direction,
              doc: changeControlCard
            }
          ]
        : []
    await commitPendingRelations(ops, id, changeControlRelations)

    const { result } = await ops.commit()
    if (result === false) {
      // The client has already refreshed the versions, so the dialog shows the actual parent and number.
      outdatedParent = true
      if (object.changeControl !== undefined && excludedChangeControl.includes(object.changeControl)) {
        object.changeControl = undefined
      }
      if (changeControlAssociation !== undefined && isSingleVersionCard(changeControlAssociation)) {
        // The card could have been linked to the version created meanwhile.
        changeControlCard = undefined
        await updateChangeControlCardOptions(changeControlAssociation)
      }
      return false
    }

    object = createDefaultObject()
    changeControlCard = undefined
    dispatch('close', id)
    return true
  }

  async function handleClose (): Promise<void> {
    const noChanges = deepEqual(object, createDefaultObject())
    if (noChanges) {
      dispatch('close')
    } else {
      showPopup(
        MessageBox,
        {
          label: products.string.CreateDialogClose,
          message: products.string.CreateDialogCloseNote
        },
        'top',
        (result?: boolean) => {
          if (result === true) {
            dispatch('close')
          }
        }
      )
    }
  }

  function createDefaultObject (): ProductVersionDraft {
    return {
      readonly: false,
      major: 1,
      minor: 0,
      patch: 0,
      codename: '',
      description: '',
      state: ProductVersionState.Active
    }
  }

  function hasChangeControl (): boolean {
    const changeControlRelation = product?.changeControlRelation
    if (changeControlRelation === undefined) return object.changeControl !== undefined
    return changeControlAssociation !== undefined && changeControlCard !== undefined
  }

  $: canSave =
    space !== undefined &&
    product !== undefined &&
    parent !== undefined &&
    object.major !== undefined &&
    object.major >= 0 &&
    object.minor !== undefined &&
    object.minor >= 0 &&
    object.patch !== undefined &&
    object.patch >= 0 &&
    (parent == null || hasChangeControl())
</script>

<FocusHandler {manager} />

<Card
  label={products.string.CreateProductVersion}
  okAction={handleOkAction}
  {canSave}
  on:close={handleClose}
  hideAttachments
>
  <svelte:fragment slot="header">
    <SpaceSelector
      bind:space
      _class={products.class.Product}
      label={products.string.Product}
      kind={'regular'}
      size={'small'}
    />
    <!-- TODO this object selector sometimes shows wrong value -->
    <ObjectBox
      _class={products.class.ProductVersion}
      value={parent?._id}
      docQuery={{ space }}
      readonly={true}
      kind={'regular'}
      size={'small'}
      label={products.string.NoProductVersionParent}
      icon={products.icon.ProductVersion}
      showNavigate={false}
      showTooltip={{ label: products.string.ProductVersionParent }}
    />
  </svelte:fragment>

  <div class="flex-row-center flex-gap-3">
    <div class="heading-medium-20">
      {formatProductVersion(object)}
    </div>
    <EditBox placeholder={products.string.Codename} bind:value={object.codename} kind="large-style" focusIndex={3} />
  </div>

  <div class="flex-row-center flex-gap-3 clear-mins">
    <div class="flex-grow flex-col">
      <StyledTextBox
        bind:content={object.description}
        placeholder={products.string.ProductVersionDescriptionPlaceholder}
        kind={'normal'}
        focusIndex={10}
        showButtons={false}
        alwaysEdit
      />
    </div>
  </div>

  <svelte:fragment slot="error">
    {#if outdatedParent}
      <span class="error-color text-sm">
        <Label label={products.string.ProductVersionParentOutdated} />
      </span>
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="pool">
    {#if parent}
      <DropdownLabelsIntl
        label={products.string.ChangeSeverity}
        items={[
          { id: 'patch', label: products.string.Patch },
          { id: 'minor', label: products.string.Minor },
          { id: 'major', label: products.string.Major }
        ]}
        bind:selected={severity}
      />
      {#if product?.changeControlRelation === undefined}
        <ObjectBox
          bind:value={object.changeControl}
          _class={documents.class.Document}
          docQuery={{
            space,
            // TODO Use more robust category id
            category: 'documents:category:DOC - CC',
            state: DocumentState.Effective
          }}
          docProps={{
            withTitle: true,
            isRegular: true,
            disableLink: true
          }}
          searchField={'code'}
          excluded={excludedChangeControl}
          kind={'regular'}
          size={'small'}
          label={products.string.ChangeControl}
          showNavigate={false}
        />
      {:else if changeControlAssociation !== undefined}
        <ObjectBox
          bind:value={changeControlCard}
          _class={getRelationCandidatesClass(changeControlAssociation.association, changeControlAssociation.direction)}
          docQuery={changeControlCardQuery}
          docProps={{ type: 'text' }}
          kind={'regular'}
          size={'small'}
          label={products.string.ChangeControl}
          showNavigate={false}
        />
      {:else}
        <span class="error-color text-sm">
          <Label label={products.string.ChangeControl} />
        </span>
      {/if}
    {/if}
  </svelte:fragment>
</Card>
