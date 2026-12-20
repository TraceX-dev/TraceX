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

import card, { type MasterTag, type Tag } from '@hcengineering/card'
import core, { AccountRole, roleOrder, type Class, type Doc, type Ref, type TxOperations } from '@hcengineering/core'

export class CardTypeError extends Error {
  constructor (
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'CardTypeError'
  }
}

/** Applies the workspace role required for editing card type definitions. */
export function requireCardTypeEditor (role: AccountRole): void {
  if (!(roleOrder[role] >= roleOrder[AccountRole.Maintainer])) {
    throw new CardTypeError('card_type_edit_forbidden', 'Editing card types requires a workspace maintainer or owner.')
  }
}

/** Reads the current model class through the authenticated workspace client. */
export async function findActiveModelClass (client: TxOperations, id: string): Promise<Class<Doc> | undefined> {
  const owner = await client.findOne(core.class.Class, { _id: id as Ref<Class<Doc>>, space: core.space.Model })
  return owner !== undefined && 'removed' in owner && owner.removed === true ? undefined : owner
}

/** Reads the current card type or tag from the workspace model. */
export async function findActiveCardType (client: TxOperations, id: string): Promise<MasterTag | Tag> {
  const owner = await findActiveModelClass(client, id)
  if (owner?._class !== card.class.MasterTag && owner?._class !== card.class.Tag) {
    throw new CardTypeError('invalid_card_type_id', 'Use an active card type or tag ID from card_master_tag_details.')
  }
  return owner
}
