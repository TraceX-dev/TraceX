<!--
  Copyright © 2023 Hardcore Engineering Inc.
  Copyright © 2026 TraceX SAS.
-->

<script lang="ts">
  import { type Training } from '@hcengineering/training'
  import { DocNavLink } from '@hcengineering/view-resources'

  export let value: Training
  export let disabled: boolean = false
</script>

{#if value}
  <div class="content-halfcontent-color">
    <DocNavLink object={value} {disabled} noOverflow accent>
      <span class="whitespace-nowrap fs-bold" data-id="training-code">
        {value.code}
      </span>
    </DocNavLink>
  </div>
{/if}
