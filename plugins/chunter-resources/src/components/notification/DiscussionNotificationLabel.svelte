<!--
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
-->
<script lang="ts">
  import { type Discussion, getDiscussionTitle } from '@hcengineering/chunter'
  import { type DocNotifyContext } from '@hcengineering/notification'
  import { getClient } from '@hcengineering/presentation'
  import { Label } from '@hcengineering/ui'

  import chunter from '../../plugin'
  import { discussionIdentifierProvider } from '../../utils'

  // svelte-ignore unused-export-let
  export let context: DocNotifyContext
  export let object: Discussion

  const client = getClient()

  // Discussion names repeat across objects ("General"), so the owner title goes first, as in emails.
  let owner = ''

  $: title = getDiscussionTitle(object)
  $: void loadOwner(object)

  async function loadOwner (discussion: Discussion): Promise<void> {
    const result = await discussionIdentifierProvider(client, discussion._id, discussion)
    if (discussion._id === object._id) owner = result
  }
</script>

<span class="flex-presenter flex-gap-1">
  {#if owner !== ''}
    <span class="overflow-label" title={owner}>{owner}</span>
    <span class="separator">›</span>
  {/if}
  <span class="overflow-label" {title}>
    {#if title !== undefined}{title}{:else}<Label label={chunter.string.UntitledDiscussion} />{/if}
  </span>
</span>

<style lang="scss">
  .separator {
    flex-shrink: 0;
    font-weight: 400;
    color: var(--global-tertiary-TextColor);
  }
</style>
