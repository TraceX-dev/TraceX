<!--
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
  import type { Card } from '@hcengineering/card'
  import type { Ref } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import card from '../plugin'
  import CardPresenter from './CardPresenter.svelte'

  export let _id: Ref<Card> | undefined = undefined
  export let title: string | undefined = undefined

  const client = getClient()
  let doc: Card | undefined
  let loaded = false
  let requestId = 0

  async function load (id: Ref<Card> | undefined): Promise<void> {
    const current = ++requestId
    doc = undefined
    if (id === undefined) {
      loaded = true
      return
    }
    loaded = false
    try {
      const res = await client.findOne(card.class.Card, { _id: id })
      if (current !== requestId) return
      doc = res
    } catch (err) {
      // Search results can render many titles at once; fall back to the indexed title quietly.
      if (current === requestId) console.warn('CardSearchTitle: failed to load card', id, err)
    } finally {
      if (current === requestId) {
        loaded = true
      }
    }
  }

  $: void load(_id)
</script>

{#if doc}
  <CardPresenter value={doc} type="text" showVersion={false} />
{:else if loaded || title}
  <span class="overflow-label">{title ?? ''}</span>
{/if}
