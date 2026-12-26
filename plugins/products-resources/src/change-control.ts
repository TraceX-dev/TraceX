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

import card from '@hcengineering/card'
import core, {
  type AccountUuid,
  type Association,
  type Class,
  type Client,
  type Doc,
  type Ref,
  type Relation
} from '@hcengineering/core'
import products, { ProductVersionState, type Product, type ProductVersion } from '@hcengineering/products'

export interface ProductVersionCardAssociation {
  association: Association
  direction: 'A' | 'B'
}

function isCardClass (client: Client, _class: Ref<Class<Doc>>): boolean {
  try {
    return client.getHierarchy().isDerived(_class, card.class.Card)
  } catch {
    return false
  }
}

/** Returns manually editable relations between product versions and cards. */
export function getProductVersionCardAssociations (client: Client): ProductVersionCardAssociation[] {
  const hierarchy = client.getHierarchy()
  const productVersionClasses = new Set<Ref<Class<Doc>>>([
    products.class.ProductVersion,
    ...hierarchy.getAncestors(products.class.ProductVersion)
  ])
  const result: ProductVersionCardAssociation[] = []

  for (const association of client.getModel().findAllSync(core.class.Association, {})) {
    if (association.automationOnly === true) continue

    if (
      productVersionClasses.has(association.classA) &&
      association.nameB.trim().length > 0 &&
      isCardClass(client, association.classB)
    ) {
      result.push({ association, direction: 'B' })
    } else if (
      productVersionClasses.has(association.classB) &&
      association.nameA.trim().length > 0 &&
      isCardClass(client, association.classA)
    ) {
      result.push({ association, direction: 'A' })
    }
  }

  return result
}

export function getProductVersionCardAssociation (
  client: Client,
  association: Ref<Association>
): ProductVersionCardAssociation | undefined {
  return getProductVersionCardAssociations(client).find((candidate) => candidate.association._id === association)
}

/**
 * Whether the change control of a product version can be changed afterwards.
 * Only the latest (active, not released) version can be changed, and only by an owner of the product
 * or by a member whose product role allows updating the product (Manager, QARA).
 */
export function canChangeProductVersionChangeControl (
  version: Pick<ProductVersion, 'state' | 'readonly'>,
  product: Pick<Product, 'owners'> | undefined,
  account: AccountUuid,
  canUpdateProduct: boolean
): boolean {
  if (product === undefined) return false
  if (version.state !== ProductVersionState.Active || version.readonly) return false
  return (product.owners ?? []).includes(account) || canUpdateProduct
}

/** The side of a relation that points to the product version. */
export function getProductVersionRelationQuery (
  association: ProductVersionCardAssociation,
  version: Ref<ProductVersion>
): Partial<Pick<Relation, 'association' | 'docA' | 'docB'>> {
  return association.direction === 'B'
    ? { association: association.association._id, docA: version }
    : { association: association.association._id, docB: version }
}

/** Whether a card can be the change control of one product version only. */
export function isSingleVersionCard ({ association, direction }: ProductVersionCardAssociation): boolean {
  return association.type === '1:1' || (association.type === '1:N' && direction === 'B')
}

/** The card a relation links to the product version. */
export function getRelatedCard (association: ProductVersionCardAssociation, relation: Relation): Ref<Doc> {
  return association.direction === 'B' ? relation.docB : relation.docA
}
