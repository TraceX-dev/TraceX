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
  import type { IntlString } from '@hcengineering/platform'
  import { Label } from '@hcengineering/ui'

  import chunter from '../plugin'

  export let label: IntlString
  export let optional: boolean = false
</script>

<span class="form-label">
  <Label {label} />{#if optional}<span class="form-label__optional"
      >{'\u00a0— '}<Label label={chunter.string.Optional} /></span
    >{/if}
</span>

<style lang="scss">
  .form-label {
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.25rem;
    color: var(--global-primary-TextColor);

    &__optional {
      font-weight: 400;
      color: var(--global-secondary-TextColor);
    }
  }
</style>
