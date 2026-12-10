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
  import { type Discussion, DiscussionStatus } from '@hcengineering/chunter'
  import { Icon, IconCheckCircle, tooltip } from '@hcengineering/ui'

  import chunter from '../../plugin'
  import { getDiscussionVisibility } from '../../utils'

  export let value: Discussion | undefined = undefined

  $: status = value?.status ?? DiscussionStatus.Open
  $: visibility = value !== undefined ? getDiscussionVisibility(value) : 'public'

  // A resolved or waiting discussion shows its status mark, an open one shows its visibility level.
  $: icon =
    status === DiscussionStatus.Resolved
      ? IconCheckCircle
      : status === DiscussionStatus.Waiting
        ? chunter.icon.Waiting
        : visibility === 'private'
          ? chunter.icon.Lock
          : visibility === 'participants'
            ? chunter.icon.Collaborators
            : chunter.icon.Globe
  $: label =
    status === DiscussionStatus.Resolved
      ? chunter.string.Resolved
      : status === DiscussionStatus.Waiting
        ? chunter.string.WaitingForFeedback
        : visibility === 'private'
          ? chunter.string.VisibilityMembersDescription
          : visibility === 'participants'
            ? chunter.string.VisibilityParticipantsDescription
            : chunter.string.VisibilitySpaceDescription
</script>

<span
  class="status flex-center caption-color"
  class:resolved={status === DiscussionStatus.Resolved}
  class:waiting={status === DiscussionStatus.Waiting}
>
  <span class="flex-center" use:tooltip={{ label }}>
    <Icon {icon} size="small" />
  </span>
</span>

<style lang="scss">
  .status {
    width: 1rem;
    height: 1rem;
  }

  .resolved {
    color: var(--positive-button-default);
  }

  .waiting {
    color: var(--theme-warning-color);
  }
</style>
