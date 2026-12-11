<!--
// Copyright © 2024 Hardcore Engineering Inc.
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
  import love from '@hcengineering/love'
  import { Breadcrumbs, Header, Scroller } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import LiveNowSection from './office/LiveNowSection.svelte'
  import RoomsSection from './office/RoomsSection.svelte'

  const NOW_REFRESH_MS = 30 * 1000

  let now = Date.now()
  const timer = setInterval(() => {
    now = Date.now()
  }, NOW_REFRESH_MS)
  onDestroy(() => {
    clearInterval(timer)
  })
</script>

<Header
  allowFullsize={false}
  type="type-aside"
  hideBefore={true}
  hideActions={false}
  hideDescription={true}
  adaptive="disabled"
  closeOnEscape={false}
  on:close
>
  <Breadcrumbs items={[{ label: love.string.Office }]} currentOnly />
</Header>
<div class="hulyModal-container noTopIndent type-aside">
  <div class="hulyModal-content">
    <Scroller>
      <div class="flex-col flex-gap-4 p-4">
        <LiveNowSection {now} />
        <RoomsSection {now} />
      </div>
    </Scroller>
  </div>
</div>
