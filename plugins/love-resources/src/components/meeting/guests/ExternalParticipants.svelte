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
//
-->
<script lang="ts">
  import { Label } from '@hcengineering/ui'

  import { roomGuests } from '../../../guests'
  import love from '../../../plugin'
</script>

{#if $roomGuests.length > 0}
  <div class="external">
    <Label label={love.string.ExternalParticipants} params={{ count: $roomGuests.length }} />
  </div>
{/if}

<style lang="scss">
  .external {
    flex-shrink: 0;
    align-self: center;
    margin: var(--spacing-1) auto 0;
    padding: var(--spacing-0_5) var(--spacing-1);
    width: fit-content;
    font-weight: 500;
    font-size: 0.75rem;
    color: var(--theme-caption-color);
    border: 1px solid var(--theme-warning-color);
    border-radius: var(--small-BorderRadius);
  }
</style>
