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

import core, { generateId, type Doc, type EnumOf, type Ref, type TxOperations } from '@hcengineering/core'
import process, {
  authoringDataEqual,
  parseContext,
  ProcessAuthoringError,
  remapAuthoringReferences,
  validateAuthoringModelOperations,
  type AuthoringNativeDocument,
  type ContextId,
  type Method,
  type Process,
  type Step,
  type StepId,
  type Transition
} from '@hcengineering/process'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../../auth'
import { jsonStructuredText, jsonText } from '../../mcp'
import type { WorkspaceManager } from '../../workspace'
import { CardTypeError, findActiveCardType, requireCardTypeEditor } from '../card/type-access'
import { meWorkspacesToolId } from '../me/tool-ids'
import { packageInspectInstalledToolId } from '../package/tool-ids'

export const PROCESS_EDIT_ACTIONS_TOOL = 'process_edit_actions'

interface ActionPosition {
  beforeActionId?: string
  afterActionId?: string
}

interface InsertAction extends ActionPosition {
  operation: 'insert'
  methodId: string
  params?: Record<string, unknown>
}

interface UpdateAction {
  operation: 'update'
  actionId: string
  params?: Record<string, unknown>
  unsetParams?: string[]
}

interface MoveAction extends ActionPosition {
  operation: 'move'
  actionId: string
}

interface RemoveAction {
  operation: 'remove'
  actionId: string
}

interface EditActionsInput {
  workspace: string
  processId: string
  transitionId: string
  expectedModifiedOn: number
  edits: Array<InsertAction | UpdateAction | MoveAction | RemoveAction>
}

class ActionEditError extends Error {
  constructor (
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'ActionEditError'
  }
}

function getActionIndex (actions: Step<Doc>[], id: string): number {
  const index = actions.findIndex((action) => action._id === id)
  if (index === -1) throw new ActionEditError('action_not_found', `Action ${id} is unavailable on this transition.`)
  return index
}

function insertAction (actions: Step<Doc>[], step: Step<Doc>, position: ActionPosition): void {
  const { beforeActionId, afterActionId } = position
  if (beforeActionId !== undefined && afterActionId !== undefined) {
    throw new ActionEditError('invalid_action_position', 'Choose a single beforeActionId or afterActionId.')
  }
  const anchor = beforeActionId ?? afterActionId
  const index =
    anchor === undefined ? actions.length : getActionIndex(actions, anchor) + (afterActionId === undefined ? 0 : 1)
  actions.splice(index, 0, step)
}

function getMethod (client: TxOperations, methodId: string): Method<Doc> {
  const id = (methodId.includes(':') ? methodId : `process:method:${methodId}`) as Ref<Method<Doc>>
  const method = client.getModel().findObject(id)
  if (method?._class !== process.class.Method) {
    throw new ActionEditError(
      'action_method_not_found',
      `Method ${id} is unavailable. Read the installed method contracts.`
    )
  }
  return method
}

async function validateParams (
  client: TxOperations,
  definition: Process,
  method: Method<Doc>,
  params: Record<string, unknown>
): Promise<void> {
  for (const key of method.requiredParams) {
    if (!Object.hasOwn(params, key) || params[key] == null || params[key] === '') {
      throw new ActionEditError('action_parameter_required', `${method._id} requires ${key}.`)
    }
  }

  if (method._id === process.method.UpdateCard) {
    if (Object.keys(params).length === 0) {
      throw new ActionEditError('action_parameter_required', 'UpdateCard requires at least one card field.')
    }
    const hierarchy = client.getHierarchy()
    for (const [key, value] of Object.entries(params)) {
      const storedKey = definition.bindings?.[key] ?? key
      const field = hierarchy.findAttribute(definition.masterTag, storedKey)
      if (field === undefined) {
        throw new ActionEditError(
          'action_field_not_found',
          `Use a stored card field key or a bound attribute slot: ${key}.`
        )
      }
      if (field.type._class === core.class.EnumOf && value != null && parseContext(value) === undefined) {
        const enumeration = await client.findOne(core.class.Enum, { _id: (field.type as EnumOf).of })
        if (typeof value !== 'string' || enumeration?.enumValues.includes(value) !== true) {
          throw new ActionEditError(
            'invalid_action_field_value',
            `Use an exact Select option for ${key} from card_master_tag_details.`
          )
        }
      }
    }
  }

  if (method._id === process.method.LockSection || method._id === process.method.UnlockSection) {
    const target = params._id
    if (typeof target !== 'string' || target.trim() === '') {
      throw new ActionEditError('invalid_action_section', 'Supply a local card type or tag ID as _id.')
    }
    if (parseContext(target) === undefined) await findActiveCardType(client, target)
  }
}

function outputIds (step: Step<Doc>): ContextId[] {
  return [...(step.context == null ? [] : [step.context._id]), ...(step.results ?? []).map((result) => result._id)]
}

function transitionReferences (transition: Transition): AuthoringNativeDocument {
  return {
    _id: transition._id,
    _class: transition._class,
    space: transition.space,
    triggerParams: transition.triggerParams,
    actions: transition.actions.map(({ params, results }) => ({
      params,
      inputs: results?.map((result) => result.selectionSpace)
    }))
  }
}

async function checkRemovedOutputs (
  client: TxOperations,
  definition: Process,
  current: Transition,
  actions: Step<Doc>[]
): Promise<Transition[] | undefined> {
  const retained = new Set(actions.flatMap(outputIds))
  const removed = current.actions.flatMap(outputIds).filter((id) => !retained.has(id))
  if (removed.length === 0) return undefined

  const transitions = await client.findAll(process.class.Transition, {
    process: definition._id,
    space: core.space.Model
  })
  const references = [
    ...transitions.filter((transition) => transition._id !== current._id),
    { ...current, actions }
  ].map(transitionReferences)
  const remapped = remapAuthoringReferences(references, new Map(removed.map((id) => [id, generateId()])))
  if (!authoringDataEqual(references, remapped)) {
    throw new ActionEditError(
      'action_output_in_use',
      'An action output is still referenced in this process. Edit its consumers before removing the action.'
    )
  }
  return transitions
}

async function editActions (client: TxOperations, input: EditActionsInput): Promise<Record<string, unknown>> {
  const reloadMessage = `Reload the process and transition with ${packageInspectInstalledToolId} before retrying.`
  const conflict = (): ActionEditError => new ActionEditError('transition_changed', reloadMessage)
  const definition = await client.findOne(process.class.Process, {
    _id: input.processId as Ref<Process>,
    space: core.space.Model
  })
  if (definition === undefined) throw new ActionEditError('process_not_found', reloadMessage)
  const query = { _id: input.transitionId as Ref<Transition>, process: definition._id, space: core.space.Model }
  const transition = await client.findOne(process.class.Transition, query)
  if (transition === undefined) throw new ActionEditError('transition_not_found', reloadMessage)
  if (transition.modifiedOn !== input.expectedModifiedOn) throw conflict()

  const owner = await findActiveCardType(client, definition.masterTag)
  const actions = [...transition.actions]
  const changed = new Set<StepId>()
  for (const edit of input.edits) {
    if (edit.operation === 'insert') {
      const method = getMethod(client, edit.methodId)
      const step: Step<Doc> = {
        _id: String(generateId()) as StepId,
        methodId: method._id,
        params: { ...method.defaultParams, ...edit.params },
        context:
          method.createdContext == null
            ? null
            : { _id: String(generateId()) as ContextId, _class: method.createdContext._class }
      }
      insertAction(actions, step, edit)
      changed.add(step._id)
      continue
    }
    const index = getActionIndex(actions, edit.actionId)
    const step = actions[index]
    if (edit.operation === 'update') {
      const params = { ...step.params, ...edit.params }
      for (const key of edit.unsetParams ?? []) Reflect.deleteProperty(params, key)
      actions[index] = { ...step, params }
      changed.add(step._id)
    } else {
      actions.splice(index, 1)
      if (edit.operation === 'move') insertAction(actions, step, edit)
    }
  }

  if (authoringDataEqual(actions, transition.actions)) {
    return { processId: definition._id, transitionId: transition._id, modifiedOn: transition.modifiedOn, actions }
  }
  const edited = actions.filter((step) => changed.has(step._id))
  if (edited.length > 0) {
    validateAuthoringModelOperations([{ ...transition, actions: edited }], client.getModel(), client.getHierarchy())
    for (const step of edited) await validateParams(client, definition, getMethod(client, step.methodId), step.params)
  }
  const dependencies = await checkRemovedOutputs(client, definition, transition, actions)
  const batch = client.apply(definition._id)
  batch.match(process.class.Process, {
    _id: definition._id,
    space: definition.space,
    modifiedOn: definition.modifiedOn
  })
  batch.match(owner._class, { _id: owner._id, space: core.space.Model, removed: { $ne: true } })
  batch.match(process.class.Transition, { ...query, modifiedOn: input.expectedModifiedOn })
  if (dependencies !== undefined) {
    for (const other of dependencies) {
      if (other._id === transition._id) continue
      batch.match(process.class.Transition, { _id: other._id, process: definition._id, modifiedOn: other.modifiedOn })
    }
    batch.notMatch(process.class.Transition, {
      process: definition._id,
      _id: { $nin: dependencies.map((item) => item._id) }
    })
  }
  await batch.update(transition, { actions })
  if (!(await batch.commit()).result) throw conflict()
  const latest = await client.findOne(process.class.Transition, query)
  if (latest === undefined || !authoringDataEqual(latest.actions, actions)) throw conflict()
  return { processId: definition._id, transitionId: latest._id, modifiedOn: latest.modifiedOn, actions: latest.actions }
}

/** Registers ordered action edits on a live process transition. */
export function registerProcessActionTools (server: McpServer, auth: TraceXAuthInfo, manager: WorkspaceManager): void {
  const id = { type: 'string', minLength: 1 }
  const params = { type: 'object', additionalProperties: true }
  const position = { beforeActionId: id, afterActionId: id }
  const edit = (
    operation: string,
    properties: Record<string, unknown>,
    required: string[]
  ): Record<string, unknown> => ({
    type: 'object',
    properties: { operation: { const: operation }, ...properties },
    required: ['operation', ...required],
    additionalProperties: false
  })
  server.registerTool(
    PROCESS_EDIT_ACTIONS_TOOL,
    {
      title: 'Edit actions on a workspace process transition',
      description: `Edit actions in place after the user requests changes. Requires a workspace maintainer or owner. Read the current processId, transition _id, modifiedOn and action IDs from ${packageInspectInstalledToolId}. Submit ordered edits with the transition's modifiedOn as expectedModifiedOn. Insert with an installed methodId and native params, using beforeActionId or afterActionId to position it. Update merges params and optionally removes keys via unsetParams. Move repositions an action and remove deletes one. Use package_contracts and card_master_tag_details to resolve method parameters, stored field keys, exact Select values and section IDs.`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      inputSchema: fromJsonSchema<EditActionsInput>({
        type: 'object',
        properties: {
          workspace: { ...id, description: `Exact workspace ID from ${meWorkspacesToolId}.` },
          processId: id,
          transitionId: id,
          expectedModifiedOn: { type: 'integer', minimum: 0 },
          edits: {
            type: 'array',
            minItems: 1,
            items: {
              oneOf: [
                edit('insert', { methodId: id, params, ...position }, ['methodId']),
                edit('update', { actionId: id, params, unsetParams: { type: 'array', items: id } }, ['actionId']),
                edit('move', { actionId: id, ...position }, ['actionId']),
                edit('remove', { actionId: id }, ['actionId'])
              ]
            }
          }
        },
        required: ['workspace', 'processId', 'transitionId', 'expectedModifiedOn', 'edits'],
        additionalProperties: false
      })
    },
    async (args) => {
      try {
        const connection = await manager.getConnection(
          auth.extra.accountToken,
          args.workspace,
          auth.extra.workspaceId,
          true
        )
        requireCardTypeEditor(connection.role)
        return jsonStructuredText({ workspace: args.workspace, ...(await editActions(connection.client, args)) })
      } catch (error) {
        if (error instanceof CardTypeError || error instanceof ActionEditError) {
          return jsonText({ workspace: args.workspace, error: { code: error.code, message: error.message } }, true)
        }
        if (error instanceof ProcessAuthoringError) {
          return jsonText(
            { workspace: args.workspace, error: { code: 'invalid_action', message: error.message, path: error.path } },
            true
          )
        }
        return jsonText(
          {
            workspace: args.workspace,
            error: {
              code: 'process_edit_failed',
              message: 'Check workspace access and reload the process before retrying.'
            }
          },
          true
        )
      }
    }
  )
}
