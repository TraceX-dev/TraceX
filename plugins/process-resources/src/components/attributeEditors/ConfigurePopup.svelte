<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import core, { AnyAttribute, ArrOf, Association, Class, Doc, DocumentQuery, Ref, RefTo } from '@hcengineering/core'
  import presentation, { Card, getClient } from '@hcengineering/presentation'
  import { Context, Func, Process, ProcessFunction, SelectedContext } from '@hcengineering/process'
  import {
    ButtonIcon,
    CheckBox,
    Component,
    closeTooltip,
    eventToHTMLElement,
    IconClose,
    IconSettings,
    Label,
    resizeObserver,
    Scroller,
    showPopup,
    Submenu,
    Toggle
  } from '@hcengineering/ui'
  import { AttributeCategory } from '@hcengineering/view'
  import { createEventDispatcher } from 'svelte'
  import plugin from '../../plugin'
  import { canAggregateRelation, getArrayAggregates, setArraySourceMode } from '../../utils'
  import RelationVersionsEditor from '../settings/RelationVersionsEditor.svelte'
  import FallbackEditor from '../contextEditors/FallbackEditor.svelte'
  import RelationTableConfigPopup from '../contextEditors/RelationTableConfigPopup.svelte'
  import RelationAggregateConfigPopup from '../contextEditors/RelationAggregateConfigPopup.svelte'
  import FindObjectsEditor from '../contextEditors/FindObjectsEditor.svelte'

  export let process: Process
  export let contextValue: SelectedContext
  export let context: Context
  export let attribute: AnyAttribute
  export let attrClass: Ref<Class<Doc>>
  export let category: AttributeCategory
  export let onChange: (contextValue: SelectedContext) => void
  export let allowArray: boolean = false
  export let forbidValue: boolean = false

  const client = getClient()
  const hierarchy = client.getHierarchy()

  const dispatch = createEventDispatcher()

  const elements: HTMLElement[] = []

  function getProjection (
    value: SelectedContext,
    definition: Process
  ): { of: Ref<Class<Doc>>, canAggregate: boolean } | undefined {
    if (value.type === 'relation') {
      const associationId = (definition.bindings?.[value.association] ?? value.association) as typeof value.association
      const association = client.getModel().findObject(associationId)
      if (association === undefined) return undefined
      return {
        of:
          value.relationAttr === true
            ? association._id
            : value.direction === 'A'
              ? association.classA
              : association.classB,
        canAggregate: canAggregateRelation(association, value.direction)
      }
    }
    if (value.type === 'nested') {
      const path = definition.bindings?.[value.path] ?? value.path
      const source = hierarchy.findAttribute(definition.masterTag, path)
      if (source?.type._class !== core.class.ArrOf) return undefined
      const element = (source.type as ArrOf<Doc>).of
      if (element._class === core.class.RefTo) return { of: (element as RefTo<Doc>).to, canAggregate: true }
    }
  }

  function getSourceObjectAttribute (sourceClass: Ref<Class<Doc>>, attribute: AnyAttribute): AnyAttribute {
    const type: RefTo<Doc> = {
      label: core.string.Ref,
      _class: core.class.RefTo,
      to: sourceClass
    }
    return {
      ...attribute,
      attributeOf: sourceClass,
      type
    }
  }

  $: projection = getProjection(contextValue, process)
  $: sourceReduceAttribute = projection !== undefined ? getSourceObjectAttribute(projection.of, attribute) : attribute
  $: fieldKey = process.bindings?.[contextValue.key] ?? contextValue.key
  $: projectedField =
    projection !== undefined && fieldKey !== '_id' && fieldKey !== '' && hierarchy.hasClass(projection.of)
      ? hierarchy.findAttribute(projection.of, fieldKey)
      : undefined
  $: reduceAttribute = projectedField ?? sourceReduceAttribute

  const keyDown = (event: KeyboardEvent, index: number): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const visible = elements.filter((element) => element?.isConnected)
      const step = event.key === 'ArrowDown' ? 1 : -1
      visible[(visible.indexOf(elements[index]) + visible.length + step) % visible.length]?.focus()
    }

    if (event.key === 'ArrowLeft') {
      dispatch('close')
    }
  }

  function getReduceFunctions (): Ref<ProcessFunction>[] {
    const model = client.getModel()
    const h = client.getHierarchy()
    const res: Ref<ProcessFunction>[] = []
    const all = model.findAllSync(plugin.class.ProcessFunction, { type: 'reduce' })
    for (const f of all) {
      if (f.category === undefined || (allowArray && f.category === 'array')) {
        if (f.of === core.class.ArrOf || h.isDerived(f.of, attrClass)) {
          res.push(f._id)
        }
      }
    }
    return res
  }

  const reduceFuncs = getReduceFunctions()

  $: aggregateModes =
    projection?.canAggregate === true && projectedField !== undefined && category === 'attribute'
      ? getArrayAggregates(client, projectedField.type._class, attribute.type._class)
      : []
  $: sourceModes =
    aggregateModes.length > 0 && projectedField?.type._class !== attribute.type._class
      ? aggregateModes
      : [...reduceFuncs, ...aggregateModes]
  $: firstFunction = contextValue.functions?.[0]
  $: activeAggregate =
    contextValue.sourceFunction === undefined &&
    firstFunction !== undefined &&
    aggregateModes.includes(firstFunction.func)
      ? firstFunction
      : undefined
  $: selectedMode = contextValue.sourceFunction ?? activeAggregate
  $: sourceMode = selectedMode !== undefined && getFunction(selectedMode.func) !== undefined ? selectedMode : undefined
  $: showSourceMode = sourceMode !== undefined || aggregateModes.length > 0
  $: firstTransformIndex = activeAggregate !== undefined ? 1 : 0
  $: transforms = (contextValue.functions ?? []).slice(firstTransformIndex)

  $: availableFunctions = getAvailableFunctions(contextValue.functions, attrClass, category)

  function getAvailableFunctions (
    functions: Func[] | undefined,
    attrClass: Ref<Class<Doc>>,
    category: AttributeCategory
  ): Ref<ProcessFunction>[] {
    const result: Ref<ProcessFunction>[] = []
    const query: DocumentQuery<ProcessFunction> = {
      type: 'transform',
      category
    }
    if (category !== 'array') {
      query.of = attrClass
    }
    const allFunctions = client.getModel().findAllSync(plugin.class.ProcessFunction, query)
    for (const f of allFunctions) {
      if (functions === undefined || f.allowMany === true || functions.findIndex((p) => p.func === f._id) === -1) {
        result.push(f._id)
      }
    }
    return result
  }

  $: functionButtonIndex = transforms.length + (showSourceMode ? 1 : 0)

  function onFallback (e: MouseEvent): void {
    showPopup(FallbackEditor, { contextValue, attribute }, eventToHTMLElement(e), (res) => {
      if (res != null) {
        if (res.value !== undefined) {
          contextValue.fallbackValue = res.value
        } else {
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete contextValue.fallbackValue
        }
        onChange(contextValue)
      }
    })
  }

  function onFunctionSelect (e: Ref<ProcessFunction>): void {
    onFunction(e, {}, addFunction)
  }

  function addFunction (func: Func): void {
    const arr = contextValue.functions ?? []
    arr.push(func)
    contextValue.functions = arr
    onChange(contextValue)
  }

  function onSourceFunctionSelect (e: Ref<ProcessFunction>): void {
    onFunction(
      e,
      contextValue.sourceFunction?.props ?? {},
      (res) => {
        contextValue = setArraySourceMode(contextValue, res, aggregateModes)
      },
      sourceReduceAttribute
    )
  }

  function onSourceFunctionChange (e: Func): void {
    contextValue = setArraySourceMode(contextValue, e, aggregateModes)
    onChange(contextValue)
  }

  function onFunction (
    _func: Ref<ProcessFunction>,
    props: Record<string, any>,
    cb: (res: Func) => void,
    reduceEditorAttribute: AnyAttribute = reduceAttribute
  ) {
    const func = client.getModel().findAllSync(plugin.class.ProcessFunction, { _id: _func })[0]
    if (func.editor === undefined) {
      const res: Func = { func: _func, props: {} }
      cb(res)
      onChange(contextValue)
      closeTooltip()
    } else {
      showPopup(
        func.editor,
        {
          func,
          process,
          masterTag: process.masterTag,
          context,
          attribute: func.type === 'reduce' ? reduceEditorAttribute : attribute,
          props
        },
        elements[0],
        (res) => {
          if (res != null) {
            const result: Func = { func: _func, props: res }
            cb(result)
            onChange(contextValue)
            closeTooltip()
          }
        }
      )
    }
  }

  function onFunctionChange (e: Ref<ProcessFunction>, i: number): void {
    onFunction(e, contextValue.functions?.[i]?.props ?? {}, (res) => {
      if (contextValue.functions === undefined) {
        contextValue.functions = []
      }
      contextValue.functions[i] = res
      contextValue.functions = contextValue.functions
    })
  }

  function getFunctionSelect (i: number): (e: Ref<ProcessFunction>) => void {
    return (e: Ref<ProcessFunction>) => {
      onFunctionChange(e, i)
    }
  }

  function getFunctionChange (i: number): (e: Func) => void {
    return (e: Func) => {
      if (contextValue.functions === undefined) {
        contextValue.functions = []
      }
      contextValue.functions[i] = e
      contextValue.functions = contextValue.functions
      onChange(contextValue)
    }
  }

  function onFunctionRemove (pos: number): void {
    const arr = contextValue.functions ?? []
    if (pos !== -1) {
      arr.splice(pos, 1)
    }
    contextValue.functions = arr
    onChange(contextValue)
  }

  function onConfigure (e: MouseEvent, func: Func, pos: number): void {
    const f = getFunction(func.func)
    if (contextValue.functions === undefined || f.editor === undefined) return
    const val = contextValue.functions[pos]
    showPopup(
      f.editor,
      {
        func: f,
        masterTag: process.masterTag,
        process,
        context,
        attribute: f.type === 'reduce' ? reduceAttribute : attribute,
        props: val?.props ?? {}
      },
      eventToHTMLElement(e),
      (res) => {
        if (res != null) {
          if (contextValue.functions !== undefined) {
            const func = contextValue.functions[pos]
            if (func === undefined) return
            func.props = res
            contextValue.functions[pos] = func
            contextValue.functions = contextValue.functions
            onChange(contextValue)
          }
        }
      }
    )
  }

  function onFallbackChange (): void {
    if (contextValue.fallbackValue === undefined) {
      contextValue.fallbackValue = null
    } else {
      contextValue.fallbackValue = undefined
    }
    onChange(contextValue)
  }

  function getFunction (_id: Ref<ProcessFunction>): ProcessFunction {
    return client.getModel().findAllSync(plugin.class.ProcessFunction, { _id })[0]
  }

  function onConfigureMainFunc (e: MouseEvent): void {
    if (contextValue.type !== 'function') return
    if (contextValue.func === plugin.function.FindObjects) {
      showPopup(
        FindObjectsEditor,
        {
          context: getFunction(contextValue.func),
          process,
          target: attribute,
          props: contextValue.props,
          onSelect: (value: SelectedContext) => {
            if (contextValue.type !== 'function' || value.type !== 'function') return
            contextValue.props = value.props
            onChange(contextValue)
          }
        },
        eventToHTMLElement(e)
      )
      return
    }
    if (contextValue.func === plugin.function.RelationAggregate) {
      const props = contextValue.props ?? {}
      const rawAssociation = props.association
      if (typeof rawAssociation !== 'string') return
      const associationId = (process.bindings?.[rawAssociation] ?? rawAssociation) as Ref<Association>
      const association = client.getModel().findObject(associationId)
      if (association === undefined) return
      const direction = props.direction === 'A' ? 'A' : 'B'
      const targetClass = direction === 'A' ? association.classA : association.classB
      const resolveKey = (raw: unknown): string | undefined =>
        typeof raw === 'string' ? (process.bindings?.[raw] ?? raw) : undefined
      showPopup(
        RelationAggregateConfigPopup,
        {
          association: association._id,
          targetClass,
          label: props.name ?? (direction === 'A' ? association.nameA : association.nameB),
          aggregate: props.aggregate ?? 'sum',
          leftSource: props.leftSource,
          leftKey: resolveKey(props.leftKey),
          operator: props.operator ?? 'multiply',
          rightSource: props.rightSource,
          rightKey: resolveKey(props.rightKey)
        },
        eventToHTMLElement(e),
        (res) => {
          if (res != null && contextValue.type === 'function') {
            contextValue.props = {
              ...contextValue.props,
              ...res
            }
            onChange(contextValue)
          }
        }
      )
      return
    }
    if (!contextValue.props?.targetClass) return
    showPopup(
      RelationTableConfigPopup,
      {
        _class: contextValue.props.targetClass,
        label: contextValue.props.name ?? '',
        sort: contextValue.props.$sort
      },
      eventToHTMLElement(e),
      (res) => {
        if (res != null && contextValue.type === 'function') {
          if (res.sort != null) {
            contextValue.props = {
              ...contextValue.props,
              $sort: res.sort
            }
          } else if (contextValue.props?.$sort != null) {
            delete contextValue.props.$sort
          }
          onChange(contextValue)
        }
      }
    )
  }
</script>

{#if contextValue.type === 'userRequest'}
  <Card
    label={plugin.string.RequestFromUser}
    width={'medium'}
    canSave
    okLabel={presentation.string.Save}
    okAction={() => {
      dispatch('close')
    }}
    on:close
  >
    <div class="editor-grid">
      {#if allowArray && (contextValue.key === '' || contextValue.key === '_id')}
        <Label label={plugin.string.MultipleSelection} />
        <Toggle
          on={contextValue.multiple ?? false}
          on:change={(event) => {
            if (contextValue.type === 'userRequest') {
              contextValue.multiple = event.detail
              onChange(contextValue)
            }
          }}
        />
      {/if}
      {#if (contextValue.key === '' || contextValue.key === '_id') && hierarchy.classHierarchyMixin(attrClass, core.mixin.VersionableClass) !== undefined}
        <RelationVersionsEditor
          value={contextValue.versions ?? 'all'}
          on:change={(event) => {
            if (contextValue.type === 'userRequest') {
              contextValue.versions = event.detail
              onChange(contextValue)
            }
          }}
        />
      {/if}
      <Component
        is={plugin.component.SelectionSpaceEditor}
        props={{ process, value: contextValue.selectionSpace }}
        on:change={(event) => {
          if (contextValue.type === 'userRequest') {
            contextValue.selectionSpace = event.detail
            onChange(contextValue)
          }
        }}
      />
    </div>
  </Card>
{:else}
  <div class="selectPopup" use:resizeObserver={() => dispatch('changeContent')}>
    <div class="menu-space" />
    <Scroller>
      {#if contextValue.type === 'function' && (contextValue.func === plugin.function.FindObjects || contextValue.func === plugin.function.RelationAggregate || contextValue.props?.targetClass)}
        {@const mainFunc = getFunction(contextValue.func)}
        {#if mainFunc !== undefined}
          <!-- svelte-ignore a11y-mouse-events-have-key-events -->
          <!-- svelte-ignore a11y-no-static-element-interactions -->
          <div class="menu-item" on:click={onConfigureMainFunc}>
            <div>
              <Label label={mainFunc.label} />: {contextValue.props?.name ?? ''}
            </div>
            <div>
              <ButtonIcon icon={IconSettings} size="small" kind="tertiary" on:click={onConfigureMainFunc} />
            </div>
          </div>
          <div class="menu-separator" />
        {/if}
      {/if}
      {#if showSourceMode}
        <Submenu
          bind:element={elements[0]}
          on:keydown={(event) => {
            keyDown(event, 0)
          }}
          on:mouseover={() => {
            elements[0]?.focus()
          }}
          label={sourceMode === undefined ? plugin.string.Functions : getFunction(sourceMode.func)?.label}
          props={{
            attribute: sourceReduceAttribute,
            process,
            context,
            func: sourceMode,
            availableFunctions: sourceModes,
            onSelect: onSourceFunctionSelect,
            onChange: onSourceFunctionChange
          }}
          component={sourceMode !== undefined ? plugin.component.FunctionSubmenu : undefined}
          options={{ component: plugin.component.FunctionSelector }}
          withHover
        />
      {/if}
      {#if availableFunctions.length > 0 || transforms.length > 0}
        {#if showSourceMode}
          <div class="menu-separator" />
        {/if}
        {#each transforms as f, i}
          {@const transformIndex = firstTransformIndex + i}
          {@const buttonIndex = i + (showSourceMode ? 1 : 0)}
          {#if reduceFuncs.includes(f.func)}
            <Submenu
              bind:element={elements[buttonIndex]}
              on:keydown={(event) => {
                keyDown(event, buttonIndex)
              }}
              on:mouseover={() => {
                elements[buttonIndex]?.focus()
              }}
              label={getFunction(f.func)?.label}
              props={{
                func: f,
                attribute: reduceAttribute,
                process,
                context,
                availableFunctions: reduceFuncs,
                onSelect: getFunctionSelect(transformIndex),
                onChange: getFunctionChange(transformIndex)
              }}
              component={plugin.component.FunctionSubmenu}
              options={{ component: plugin.component.FunctionSelector }}
              withHover
            />
          {:else}
            <!-- svelte-ignore a11y-mouse-events-have-key-events -->
            <!-- svelte-ignore a11y-no-static-element-interactions -->
            <div
              class="menu-item"
              bind:this={elements[buttonIndex]}
              on:keydown={(event) => {
                keyDown(event, buttonIndex)
              }}
              on:mouseover={() => {
                elements[buttonIndex]?.focus()
              }}
            >
              <div>
                <Label label={getFunction(f.func).label} />
              </div>
              <div>
                {#if getFunction(f.func).editor}
                  <ButtonIcon
                    icon={IconSettings}
                    size="small"
                    kind="tertiary"
                    on:click={(e) => {
                      onConfigure(e, f, transformIndex)
                    }}
                  />
                {/if}
                <ButtonIcon
                  icon={IconClose}
                  size="small"
                  kind="tertiary"
                  on:click={() => {
                    onFunctionRemove(transformIndex)
                  }}
                />
              </div>
            </div>
          {/if}
        {/each}
        {#if availableFunctions.length > 0}
          <Submenu
            bind:element={elements[functionButtonIndex]}
            on:keydown={(event) => {
              keyDown(event, functionButtonIndex)
            }}
            on:mouseover={() => {
              elements[functionButtonIndex]?.focus()
            }}
            label={plugin.string.Functions}
            props={{
              availableFunctions,
              onSelect: onFunctionSelect
            }}
            options={{ component: plugin.component.FunctionSelector }}
            withHover
          />
          <!-- <div class="menu-separator" /> -->
        {/if}
      {/if}
      {#if !forbidValue}
        {#if showSourceMode || availableFunctions.length > 0 || transforms.length > 0}
          <div class="menu-separator" />
        {/if}
        <!-- svelte-ignore a11y-mouse-events-have-key-events -->
        <button
          bind:this={elements[functionButtonIndex + 1]}
          on:keydown={(event) => {
            keyDown(event, functionButtonIndex + 1)
          }}
          on:mouseover={() => {
            elements[functionButtonIndex + 1]?.focus()
          }}
          on:click={onFallbackChange}
          class="menu-item flex-gap-2 fallback"
        >
          <div class="flex-col text-left">
            <div class="label">
              <Label label={plugin.string.Required} />
            </div>
            <div class="text-sm content-dark-color">
              <Label label={plugin.string.FallbackValueError} />
            </div>
          </div>
          <!-- svelte-ignore a11y-click-events-have-key-events -->
          <!-- svelte-ignore a11y-no-static-element-interactions -->
          <div on:click|stopPropagation>
            <CheckBox
              on:value={onFallbackChange}
              checked={contextValue.fallbackValue === undefined}
              size={'medium'}
              kind={'primary'}
            />
          </div>
        </button>
        {#if contextValue.fallbackValue !== undefined}
          <!-- svelte-ignore a11y-mouse-events-have-key-events -->
          <button
            bind:this={elements[functionButtonIndex + 2]}
            on:keydown={(event) => {
              keyDown(event, functionButtonIndex + 2)
            }}
            on:mouseover={() => {
              elements[functionButtonIndex + 2]?.focus()
            }}
            on:click={onFallback}
            class="menu-item"
          >
            <span class="overflow-label pr-1">
              <Label label={plugin.string.FallbackValue} />
            </span>
          </button>
        {/if}
      {/if}
    </Scroller>
    <div class="menu-space" />
  </div>
{/if}

<style lang="scss">
  .menu-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
  }

  .fallback {
    padding-right: 1.25rem;
  }

  .label {
    font-weight: 500;
    color: var(--theme-caption-color);
  }
</style>
