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
  import { Analytics } from '@hcengineering/analytics'
  import { CardEvents, type Card, type MasterTag } from '@hcengineering/card'
  import { fillDefaults, getDiffUpdate, type DocumentUpdate, type Hierarchy, type Ref } from '@hcengineering/core'
  import { Card as CardModal, getClient } from '@hcengineering/presentation'
  import ui, { Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import card from '../plugin'
  import TypeSelector from './TypeSelector.svelte'

  export let value: Card

  const client = getClient()

  let selected: Ref<MasterTag> | null = value._class

  // Keep the field transfer rules in sync with the MCP card_change_type tool.
  function getCardTypeUpdate (
    hierarchy: Hierarchy,
    doc: Card,
    target: Ref<MasterTag>
  ): DocumentUpdate<Card> & Pick<Card, '_class'> {
    const base = card.class.Card
    const baseAttributes = hierarchy.getAllAttributes(base)
    const sourceAttributes = hierarchy.getAllAttributes(doc._class, base)
    const targetAttributes = hierarchy.getAllAttributes(target, base)
    const renamedFields = Array.from(targetAttributes.values()).filter(
      (attr) => !sourceAttributes.has(attr.name) && !baseAttributes.has(attr.name)
    )

    const stored = doc as Card & Record<string, unknown>
    const updated: Card = { ...doc }
    const updatedFields = updated as Card & Record<string, unknown>
    for (const [key, attr] of sourceAttributes) {
      const storedValue = stored[key]
      if (storedValue === undefined || targetAttributes.has(key) || baseAttributes.has(key)) continue

      const match = renamedFields.find(
        (field) => field.label === attr.label && getDiffUpdate(attr, { type: field.type }).type === undefined
      )
      if (match !== undefined) updatedFields[match.name] = storedValue
    }

    fillDefaults(hierarchy, updated, target)
    const values: DocumentUpdate<Card> & Record<string, unknown> = {}
    for (const key of targetAttributes.keys()) {
      if (!baseAttributes.has(key)) values[key] = updatedFields[key]
    }

    return { ...getDiffUpdate(doc, values), _class: target }
  }

  async function changeType (): Promise<void> {
    if (selected == null || selected === value._class) return
    await client.update(value, getCardTypeUpdate(client.getHierarchy(), value, selected))
    Analytics.handleEvent(CardEvents.TypeCreated)
  }

  const dispatch = createEventDispatcher()
</script>

<CardModal
  label={card.string.ChangeType}
  okLabel={ui.string.Ok}
  okAction={changeType}
  canSave={selected != null && selected !== value._class}
  gap={'gapV-4'}
  on:close={() => {
    dispatch('close')
  }}
  on:changeContent
>
  <div class="mb-2">
    <Label label={card.string.ChangeTypeWarning} />
  </div>
  <TypeSelector bind:value={selected} excludeBaseTypes />
</CardModal>
