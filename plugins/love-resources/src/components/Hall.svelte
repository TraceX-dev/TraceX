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
  import { loveId } from '@hcengineering/love'
  import { location, navigate, type Location } from '@hcengineering/ui'

  import { officeSpecials, type OfficeView } from '../types'
  import OfficeHome from './office/OfficeHome.svelte'

  // Sections are specials of the workbench navigator: the third path segment after the application
  let view: OfficeView
  $: view = $location.path[3] === officeSpecials.meetings ? 'meetings' : 'home'

  // Without a section (the first visit) open the overview, so the navigator shows where we are
  $: openDefault($location)

  function openDefault (loc: Location): void {
    if (loc.path[2] !== loveId || loc.path[3] !== undefined) return
    const path = [...loc.path]
    path[3] = officeSpecials.overview
    navigate({ path }, true)
  }
</script>

<OfficeHome {view} on:open />
