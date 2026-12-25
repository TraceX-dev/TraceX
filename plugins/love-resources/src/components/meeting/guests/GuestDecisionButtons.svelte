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
  import type { MeetingGuest } from '@hcengineering/love'
  import { ModernButton } from '@hcengineering/ui'

  import { admitGuest, denyGuest } from '../../../guests'
  import love from '../../../plugin'

  export let guest: MeetingGuest

  let processing = false

  async function decide (action: (guest: MeetingGuest) => Promise<void>): Promise<void> {
    processing = true
    await action(guest)
    processing = false
  }
</script>

<div class="flex-row-center flex-gap-2">
  <ModernButton
    label={love.string.AdmitKnock}
    kind={'primary'}
    size={'small'}
    disabled={processing}
    on:click={() => decide(admitGuest)}
  />
  <ModernButton
    label={love.string.DeclineKnock}
    kind={'secondary'}
    size={'small'}
    disabled={processing}
    on:click={() => decide(denyGuest)}
  />
</div>
