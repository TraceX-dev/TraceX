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
  import contact from '@hcengineering/contact'
  import { Label } from '@hcengineering/ui'
</script>

<span class="guest-badge"><Label label={contact.string.Guest} /></span>

<style lang="scss">
  .guest-badge {
    flex-shrink: 0;
    padding: 0 0.375rem;
    font-weight: 500;
    font-size: 0.6875rem;
    line-height: 1rem;
    color: #2b1600;
    background-color: var(--theme-warning-color);
    border-radius: 0.25rem;
  }
</style>
