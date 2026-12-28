<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import cardPlugin, { Card, Tag } from '@hcengineering/card'
  import { AccountRole, getCurrentAccount, hasAccountRole } from '@hcengineering/core'
  import { getClient, IconWithEmoji } from '@hcengineering/presentation'
  import setting, { settingId } from '@hcengineering/setting'
  import {
    Button,
    Chevron,
    ExpandCollapse,
    getCurrentResolvedLocation,
    getPlatformColorDef,
    Icon,
    IconAdd,
    Label,
    navigate,
    showPopup,
    themeStore,
    tooltip
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { permissionsStore } from '@hcengineering/contact-resources'
  import { canLockSection, canUnlockSection } from '../utils'
  import CardAttributes from './CardAttributes.svelte'
  import Lock from './icons/Lock.svelte'
  import Unlock from './icons/Unlock.svelte'
  import card from '../plugin'
  import MarkupProperties from './MarkupProperties.svelte'

  export let value: Card
  export let tag: Tag
  export let readonly: boolean = false
  export let ignoreKeys: string[]

  const client = getClient()
  const h = client.getHierarchy()
  const label = h.getClass(tag._id).label

  let isCollapsed = false

  export function collapse (): void {
    isCollapsed = true
  }

  export function expand (): void {
    isCollapsed = false
  }

  $: color = getPlatformColorDef(tag.background ?? 0, $themeStore.dark).color
  $: tagIcon = tag.icon === view.ids.IconWithEmoji ? IconWithEmoji : (tag.icon ?? cardPlugin.icon.Tag)
  $: tagIconProps = tag.icon === view.ids.IconWithEmoji ? { icon: tag.color, size: 'small' } : {}

  $: isEditable = h.hasMixin(tag, setting.mixin.Editable) && h.as(tag, setting.mixin.Editable).value

  $: isLocked = value.readonlySections?.includes(tag._id) ?? false
  $: canLock = canLockSection(value.space, $permissionsStore)
  $: canUnlock = canUnlockSection(value.space, $permissionsStore)
  $: _readonly = readonly || isLocked

  async function toggleLock (ev: MouseEvent): Promise<void> {
    ev.stopPropagation()
    const op = isLocked ? '$pull' : '$push'
    await client.update(value, { [op]: { readonlySections: tag._id } })
  }
</script>

<div
  class="header flex flex-gap-2 items-center w-full mt-2 mb-3 border-radius-1"
  class:dark={$themeStore.dark}
  style="background: {color + '1f'}"
>
  <div
    class="label flex flex-gap-2 flex-grow min-w-0 items-center cursor-pointer text-normal font-medium overflow-hidden"
    use:tooltip={{ label }}
    on:click={isCollapsed ? expand : collapse}
  >
    <Icon icon={tagIcon} iconProps={tagIconProps} size="small" />
    <span class="overflow-label">
      <Label {label} />
    </span>
    <span class="chevron-wrap flex items-center">
      <Chevron
        expanded={!isCollapsed}
        size="small"
        outline
        fill={$themeStore.dark ? 'var(--theme-caption-color)' : '#1f2430'}
      />
    </span>
  </div>
  <div class="btns flex flex-nowrap items-center flex-gap-1 ml-auto">
    {#if (isLocked && canUnlock) || (!isLocked && canLock)}
      <div class="lock-btn">
        <Button
          icon={isLocked ? Lock : Unlock}
          kind={'ghost'}
          disabled={readonly}
          size={'medium'}
          showTooltip={{ label: isLocked ? card.string.UnLockSection : card.string.LockSection }}
          on:click={toggleLock}
        />
      </div>
    {/if}
    {#if hasAccountRole(getCurrentAccount(), AccountRole.Maintainer) && isEditable}
      <Button
        icon={IconAdd}
        kind={'ghost'}
        size={'medium'}
        showTooltip={{ label: setting.string.AddAttribute }}
        on:click={() => {
          showPopup(setting.component.CreateAttributePopup, { _class: tag._id, isCard: true }, 'top')
        }}
      />
      <Button
        icon={setting.icon.Setting}
        kind={'ghost'}
        size={'medium'}
        showTooltip={{ label: setting.string.Setting }}
        on:click={(ev) => {
          ev.stopPropagation()
          const loc = getCurrentResolvedLocation()
          loc.path[2] = settingId
          loc.path[3] = 'types'
          loc.path[4] = tag._id
          loc.path.length = 5
          loc.fragment = undefined
          navigate(loc)
        }}
      />
    {/if}
  </div>
</div>
<ExpandCollapse isExpanded={!isCollapsed}>
  <CardAttributes object={value} _class={tag._id} to={tag.extends} readonly={_readonly} {ignoreKeys} />
  <MarkupProperties doc={value} readonly={_readonly} {tag} />
</ExpandCollapse>

<style lang="scss">
  .header {
    padding: 3px 8px;

    .label {
      color: #1f2430;
    }

    &.dark .label {
      color: var(--theme-caption-color);
    }

    .chevron-wrap {
      opacity: 0.75;
    }

    &:hover,
    &:focus-within {
      .btns {
        visibility: visible;
      }
    }

    .btns {
      visibility: hidden;

      .lock-btn {
        opacity: 0.5;
        transition: opacity 0.2s;
        &:hover {
          opacity: 1;
        }
      }
    }
  }

  @media (hover: none) {
    .header .btns {
      visibility: visible;
    }
  }
</style>
