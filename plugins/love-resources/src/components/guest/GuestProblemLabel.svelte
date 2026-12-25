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
  import type { IntlString } from '@hcengineering/platform'
  import { Label } from '@hcengineering/ui'

  import type { GuestProblem } from '../../guest-flow'
  import love from '../../plugin'

  export let problem: GuestProblem

  const messages: Record<GuestProblem, IntlString> = {
    'invalid-name': love.string.GuestPageInvalidName,
    'lobby-full': love.string.GuestPageLobbyFull,
    'meeting-full': love.string.GuestLimitReached,
    'no-answer': love.string.GuestPageNoAnswer,
    disconnected: love.string.GuestPageDisconnected,
    'outdated-page': love.string.GuestPageOutdated,
    'too-many-requests': love.string.GuestPageTooManyRequests,
    failed: love.string.GuestActionFailed
  }
</script>

<div class="problem" role="alert"><Label label={messages[problem]} /></div>

<style lang="scss">
  .problem {
    line-height: 1.25rem;
    color: var(--theme-error-color);
  }
</style>
