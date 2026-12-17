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
  import type { Class, Doc, Ref, Space } from '@hcengineering/core'
  import { provideDocScope } from '../doc-scope'

  // Declares the document or space the content works with, see `DocScope` in doc-scope.ts.
  // Has no markup of its own, like `Theme`. The scope covers the element the component is placed in:
  // put it inside of the root element of a component, or around the whole content when there is none.
  export let doc: Doc | undefined = undefined
  export let space: Ref<Space> | undefined = undefined
  export let objectId: Ref<Doc> | undefined = undefined
  export let objectClass: Ref<Class<Doc>> | undefined = undefined

  const scope = provideDocScope()
  $: scope.set({
    space: space ?? doc?.space,
    objectId: objectId ?? doc?._id,
    objectClass: objectClass ?? doc?._class
  })
</script>

<slot />
<!-- Marks the parent element, so popups opened from the content get the scope -->
<div style:display="none" use:scope.parentAction />
