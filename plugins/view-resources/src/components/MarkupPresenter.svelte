<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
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
  import { MessageViewer } from '@hcengineering/presentation'
  import { stripTags } from '@hcengineering/text'
  import { ShowMore } from '@hcengineering/ui'
  import MarkupEditor from './MarkupEditor.svelte'

  export let value: string | null | undefined
  export let inline: boolean = false
  export let readonly = false
  export let onChange: ((value: string) => void) | undefined = undefined
</script>

{#if onChange !== undefined && !readonly}
  <MarkupEditor value={value ?? ''} {onChange} kind="link" justify="left" />
{:else if inline}
  <div class="overflow-label text-left">
    {stripTags(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()}
  </div>
{:else}
  <ShowMore>
    <MessageViewer message={value ?? ''} />
  </ShowMore>
{/if}
