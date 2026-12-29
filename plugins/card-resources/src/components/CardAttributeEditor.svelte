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
  import { Card, MasterTag, Tag } from '@hcengineering/card'
  import { Doc, Mixin, toRank } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Grid, resizeObserver } from '@hcengineering/ui'
  import card from '../plugin'
  import { viewStore } from '../utils'
  import MasterTagAttributes from './MasterTagAttributes.svelte'
  import TagAttributes from './TagAttributes.svelte'

  export let value: Card
  export let readonly: boolean = false
  export let mixins: Array<Mixin<Doc>> = []
  export let ignoreKeys: string[]

  const client = getClient()
  const h = client.getHierarchy()

  let width: number = 0
  let layoutMode: 'auto' | '1' | '2' = 'auto'

  viewStore.subscribe((views) => {
    if (views[value._class] !== undefined) {
      layoutMode = views[value._class] as any
    } else {
      const masterTag = h.getClass(value._class) as MasterTag
      if (masterTag.singleColumn) {
        layoutMode = '1'
      }
    }
  })

  $: columns = layoutMode === 'auto' ? (width > 600 ? 2 : 1) : parseInt(layoutMode)

  const tagAttributes: TagAttributes[] = []
  function getMixinRankPath (mixin: Mixin<Doc>): string[] {
    return [...h.getAncestors(mixin._id)]
      .reverse()
      .filter((ancestor) => h.getClass(ancestor)._class === card.class.Tag)
      .map((ancestor) => {
        const tag = h.getClass(ancestor) as Tag
        return tag.rank ?? toRank(ancestor) ?? ''
      })
  }

  function compareRankPaths (a: string[], b: string[]): number {
    const length = Math.min(a.length, b.length)
    for (let index = 0; index < length; index++) {
      const comparison = a[index].localeCompare(b[index])
      if (comparison !== 0) return comparison
    }
    return a.length - b.length
  }

  $: sortedMixins = [...mixins].sort((a, b) => compareRankPaths(getMixinRankPath(a), getMixinRankPath(b)))
  $: tagAttributes.length = sortedMixins.length

  let masterTagAttributes: MasterTagAttributes

  export function collapseAll (): void {
    masterTagAttributes.collapse()
    tagAttributes.forEach((tag) => tag.collapse())
  }

  export function expandAll (): void {
    masterTagAttributes.expand()
    tagAttributes.forEach((tag) => tag.expand())
  }
</script>

<div use:resizeObserver={(element) => (width = element.clientWidth)}>
  <div class="masterTag">
    <MasterTagAttributes bind:this={masterTagAttributes} {readonly} {value} {ignoreKeys} fourRows={columns === 2} />
  </div>
  {#if mixins.length > 0}
    <div class="mt-3 bottom-divider" />
    <Grid column={columns} columnGap={0} rowGap={0} alignItems={'start'}>
      {#each sortedMixins as tag, i (tag._id)}
        <div
          class="tag pt-2 pr-4 pb-4 bottom-divider"
          class:withoutBorder={Math.ceil((i + 1) / columns) === Math.ceil(sortedMixins.length / columns)}
        >
          <TagAttributes bind:this={tagAttributes[i]} {readonly} {tag} {value} {ignoreKeys} />
        </div>
      {/each}
    </Grid>
  {/if}
</div>

<style lang="scss">
  .tag {
    height: 100%;
    overflow: hidden;

    @media print {
      height: auto;
      overflow: visible;
    }

    &.withoutBorder {
      padding-bottom: 0;
      border-bottom: none;
    }
  }
</style>
