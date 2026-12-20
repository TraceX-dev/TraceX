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
  import { Association, Ref } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Label } from '@hcengineering/ui'
  import { Context, Process, SelectedRelation } from '@hcengineering/process'

  export let process: Process | undefined = undefined
  export let contextValue: SelectedRelation
  export let context: Context

  const client = getClient()
  const hierarchy = client.getHierarchy()

  $: relation = context.relations[contextValue.name]
  $: assocId = (process?.bindings?.[contextValue.association] ?? contextValue.association) as Ref<Association>
  $: assoc = client.getModel().findObject(assocId)
  $: attrKey = process?.bindings?.[contextValue.key] ?? contextValue.key
  $: targetClass =
    assoc !== undefined
      ? contextValue.relationAttr === true
        ? assoc._id
        : contextValue.direction === 'A'
          ? assoc.classA
          : assoc.classB
      : undefined

  $: attr =
    contextValue.key !== '_id'
      ? ((contextValue.relationAttr === true
          ? relation?.relationAttributes?.find((p) => p.name === contextValue.key)
          : relation?.attributes?.find((p) => p.name === contextValue.key)) ??
        (targetClass !== undefined && hierarchy.hasClass(targetClass)
          ? hierarchy.findAttribute(targetClass, attrKey)
          : undefined))
      : undefined

  $: displayName =
    relation?.name ?? (assoc !== undefined ? (contextValue.direction === 'A' ? assoc.nameA : assoc.nameB) : undefined)
</script>

{#if displayName !== undefined}
  {#if contextValue.key === '_id'}
    {displayName}
  {:else if attr}
    {displayName}
    <span class="attr">
      <Label label={attr.label} />
    </span>
  {/if}
{/if}

<style lang="scss">
  .attr {
    padding: 0.125rem 0.25rem;
    border-radius: 0.25rem;
    background-color: var(--theme-navpanel-color);
  }
</style>
