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

import cardPlugin, { type Card } from '@hcengineering/card'
import { permissionsStore } from '@hcengineering/contact-resources'
import core, {
  AccountRole,
  generateId,
  getCurrentAccount,
  hasAccountRole,
  SortingOrder,
  TxOperations,
  TxProcessor,
  type Client,
  type Doc,
  type Ref,
  type Space,
  type Tx,
  type TxApplyIf,
  type TxCreateDoc,
  type TxCUD,
  type TxMixin,
  type TxResult,
  type TxUpdateDoc
} from '@hcengineering/core'
import { deepEqual } from 'fast-equals'
import { getMetadata, translate } from '@hcengineering/platform'
import { BasePresentationMiddleware, type PresentationMiddleware } from '@hcengineering/presentation'
import {
  ExecutionStatus,
  type ApproveRequest,
  type Execution,
  type ExecutionContext,
  type ProcessCustomEvent,
  type ProcessToDo
} from '@hcengineering/process'
import { getPermissions } from '@hcengineering/view-resources'
import { get } from 'svelte/store'
import { AttachmentInput } from './attachment-input'
import process from './plugin'
import { createExecution, getNextStateUserInput, pickTransition, requestResult } from './utils'

/**
 * @public
 */
export class ProcessMiddleware extends BasePresentationMiddleware implements PresentationMiddleware {
  private constructor (client: Client, next?: PresentationMiddleware) {
    super(client, next)
  }

  async notifyTx (...tx: Tx[]): Promise<void> {
    await this.provideNotifyTx(...tx)
    this.attachmentInput.notify(...tx)
  }

  async close (): Promise<void> {
    this.attachmentInput.close()
    await this.provideClose()
  }

  static create (client: Client, next?: PresentationMiddleware): ProcessMiddleware {
    return new ProcessMiddleware(client, next)
  }

  private readonly txFactory = new TxOperations(this.client, getCurrentAccount().primarySocialId).txFactory
  private readonly attachmentInput = new AttachmentInput(this.client)

  /**
   * Guests can not write the execution context. The values a task asks for are submitted with its completion
   * in `ProcessToDo.input` instead, the process service merges them into the context.
   */
  private readonly inputWithToDo = !hasAccountRole(getCurrentAccount(), AccountRole.User)

  /** Saves the context collected while completing a task. */
  private saveToDoInput (
    preTx: Array<TxCUD<Doc>>,
    completion: TxUpdateDoc<ProcessToDo>,
    execution: Execution,
    original: ExecutionContext,
    context: ExecutionContext
  ): void {
    if (!this.inputWithToDo) {
      preTx.push(this.txFactory.createTxUpdateDoc(execution._class, execution.space, execution._id, { context }))
      return
    }
    const input: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(context)) {
      if (!deepEqual(value, (original as Record<string, unknown>)[key])) input[key] = value
    }
    if (Object.keys(input).length > 0) completion.operations = { ...completion.operations, input }
  }

  private canCreateExecution (space: Ref<Space>): boolean {
    if (!getPermissions().canCreate(process.class.Execution, space)) return false
    const arePermissionsDisabled = getMetadata(core.metadata.DisablePermissions) ?? false
    return arePermissionsDisabled || !get(permissionsStore).ps[space]?.has(process.permission.ForbidRunProcess)
  }

  async tx (tx: Tx): Promise<TxResult> {
    const preTx: Array<TxCUD<Doc>> = []
    const postTx: Array<TxCUD<Doc>> = []
    const completions: Execution[] = []
    await this.handleTx(preTx, postTx, completions, tx)

    let outgoing = tx
    if (preTx.length > 0 || postTx.length > 0) {
      if (TxProcessor.isExtendsCUD(tx._class)) {
        outgoing = this.txFactory.createTxApplyIf(
          core.space.Tx,
          generateId(),
          [],
          [],
          [...preTx, tx as TxCUD<Doc>, ...postTx],
          'process',
          true
        )
      }
    }

    if (completions.length === 0) return await this.provideTx(outgoing)
    // Subscribe before sending: process notifications can arrive before the transaction response.
    const watch = this.attachmentInput.watch(completions)
    try {
      const result = await this.provideTx(outgoing)
      if ('success' in result && result.success === false) {
        watch.cancel()
      } else {
        watch.commit()
      }
      return result
    } catch (error: unknown) {
      watch.cancel()
      throw error
    }
  }

  private async handleTx (
    preTx: Array<TxCUD<Doc>>,
    postTx: Array<TxCUD<Doc>>,
    completions: Execution[],
    ...txes: Tx[]
  ): Promise<void> {
    for (const etx of txes) {
      if (etx._class === core.class.TxApplyIf) {
        const applyIf = etx as TxApplyIf
        await this.handleTx(preTx, postTx, completions, ...applyIf.txes)
      }

      await this.handleCardCreate(postTx, etx)
      await this.handleCardUpdate(preTx, etx)
      await this.handleTagAdd(postTx, etx)
      await this.handleCustomEvent(preTx, etx)
      await this.handleToDoDone(preTx, completions, etx)
      await this.handleApproveRequest(preTx, etx)
    }
  }

  private async handleCustomEvent (preTx: Array<TxCUD<Doc>>, etx: Tx): Promise<void> {
    if (etx._class !== core.class.TxCreateDoc) return
    const createTx = etx as TxCreateDoc<ProcessCustomEvent>
    if (createTx.objectClass !== process.class.ProcessCustomEvent) return

    const event = TxProcessor.createDoc2Doc(createTx)
    const execution = await this.client.findOne(process.class.Execution, {
      _id: event.execution,
      status: ExecutionStatus.Active
    })
    if (execution === undefined) return

    const transitions = this.client.getModel().findAllSync(
      process.class.Transition,
      {
        process: execution.process,
        from: execution.currentState,
        trigger: process.trigger.OnEvent
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
    if (transitions.length === 0) return

    const userInput = await this.client.findOne(process.class.EventButton, {
      execution: execution._id,
      card: event.card,
      eventType: event.eventType
    })
    const inputContext: Record<string, unknown> = {
      ...execution.context,
      eventType: event.eventType,
      userInput
    }
    const transition = await pickTransition(this.client, execution, transitions, inputContext)
    if (transition === undefined) return

    const result = await getNextStateUserInput(execution, transition, execution.context, inputContext)
    if (result?.changed === true) {
      preTx.push(
        this.txFactory.createTxUpdateDoc(execution._class, execution.space, execution._id, {
          context: result.context
        })
      )
    }
  }

  private async handleCardUpdate (preTx: Array<TxCUD<Doc>>, etx: Tx): Promise<void> {
    if (etx._class === core.class.TxUpdateDoc || etx._class === core.class.TxMixin) {
      const updateTx = etx as TxUpdateDoc<Card> | TxMixin<Card, Card>
      const hierarchy = this.client.getHierarchy()
      if (!hierarchy.isDerived(updateTx.objectClass, cardPlugin.class.Card)) return
      const executions = await this.client.findAll(process.class.Execution, {
        card: updateTx.objectId,
        status: ExecutionStatus.Active
      })
      if (executions.length === 0) return
      const card = await this.client.findOne(cardPlugin.class.Card, {
        _id: updateTx.objectId
      })
      if (card === undefined) return
      let updated: Card
      let operations: TxUpdateDoc<Card>['operations'] | TxMixin<Card, Card>['attributes']
      if (etx._class === core.class.TxUpdateDoc) {
        const documentUpdateTx = etx as TxUpdateDoc<Card>
        updated = TxProcessor.updateDoc2Doc<Card>(hierarchy.clone(card), documentUpdateTx)
        operations = documentUpdateTx.operations
      } else {
        const mixinUpdateTx = etx as TxMixin<Card, Card>
        updated = TxProcessor.updateMixin4Doc<Card, Card>(hierarchy.clone(card), mixinUpdateTx)
        operations = mixinUpdateTx.attributes
      }
      for (const execution of executions) {
        const transitions = this.client.getModel().findAllSync(
          process.class.Transition,
          {
            process: execution.process,
            from: execution.currentState,
            trigger: { $in: [process.trigger.OnCardUpdate, process.trigger.WhenFieldChanges] }
          },
          { sort: { rank: SortingOrder.Ascending } }
        )
        if (transitions.length === 0) continue
        const inputContext = {
          ...execution.context,
          card: updated,
          operations
        }
        const transition = await pickTransition(this.client, execution, transitions, inputContext)
        if (transition === undefined) continue
        const result = await getNextStateUserInput(execution, transition, execution.context, inputContext)
        if (result?.changed === true) {
          preTx.push(
            this.txFactory.createTxUpdateDoc(execution._class, execution.space, execution._id, {
              context: result.context
            })
          )
        }
      }
    }
  }

  private async handleCardCreate (postTx: Array<TxCUD<Doc>>, etx: Tx): Promise<void> {
    if (etx._class === core.class.TxCreateDoc) {
      const createTx = etx as TxCreateDoc<Card>
      const doc = TxProcessor.createDoc2Doc(createTx)
      const hierarchy = this.client.getHierarchy()
      if (!hierarchy.isDerived(createTx.objectClass, cardPlugin.class.Card)) return

      // New-version processes are created by the server trigger to avoid duplicate executions.
      if (doc.baseId !== undefined && doc.baseId !== doc._id) return
      if (!this.canCreateExecution(createTx.objectSpace)) return

      const ancestors = hierarchy
        .getAncestors(createTx.objectClass)
        .filter((p) => hierarchy.isDerived(p, cardPlugin.class.Card))

      const processes = this.client.getModel().findAllSync(process.class.Process, {
        masterTag: { $in: ancestors },
        autoStart: true
      })
      for (const proc of processes) {
        const initTransition = this.client.getModel().findAllSync(process.class.Transition, {
          process: proc._id,
          from: null,
          trigger: process.trigger.OnExecutionStart
        })[0]
        if (initTransition === undefined) continue
        const res = await createExecution(createTx.objectId, proc._id, createTx.objectSpace, this.txFactory)
        if (res !== undefined) postTx.push(res)
      }
    }
  }

  private async handleTagAdd (postTx: Array<TxCUD<Doc>>, tx: Tx): Promise<void> {
    if (tx._class !== core.class.TxMixin) return
    const mixinTx = tx as TxMixin<Card, Card>
    const hierarchy = this.client.getHierarchy()
    if (!hierarchy.isDerived(mixinTx.objectClass, cardPlugin.class.Card)) return
    if (Object.keys(mixinTx.attributes).length !== 0) return
    if (!this.canCreateExecution(mixinTx.objectSpace)) return

    const processes = this.client
      .getModel()
      .findAllSync(process.class.Process, { masterTag: mixinTx.mixin, autoStart: true })
    for (const proc of processes) {
      const initTransition = this.client.getModel().findAllSync(process.class.Transition, {
        process: proc._id,
        from: null,
        trigger: process.trigger.OnExecutionStart
      })[0]
      if (initTransition === undefined) continue
      const res = await createExecution(mixinTx.objectId, proc._id, mixinTx.objectSpace, this.txFactory)
      if (res !== undefined) postTx.push(res)
    }
  }

  private async handleApproveRequest (preTx: Array<TxCUD<Doc>>, etx: Tx): Promise<void> {
    if (etx._class === core.class.TxUpdateDoc) {
      const cud = etx as TxUpdateDoc<ApproveRequest>
      if (cud.objectClass !== process.class.ApproveRequest) return
      if (cud.operations.doneOn == null || cud.operations.approved == null) return
      const approveRequest = await this.client.findOne(process.class.ApproveRequest, {
        _id: cud.objectId
      })
      if (approveRequest === undefined) return
      const execution = await this.client.findOne(process.class.Execution, {
        _id: approveRequest.execution
      })
      if (execution === undefined) return
      // Guests submit only the values that differ from the saved context.
      const original = { ...execution.context }
      const transitions = this.client.getModel().findAllSync(
        process.class.Transition,
        {
          process: execution.process,
          from: execution.currentState,
          trigger: cud.operations.approved
            ? process.trigger.OnApproveRequestApproved
            : process.trigger.OnApproveRequestRejected
        },
        { sort: { rank: SortingOrder.Ascending } }
      )
      const updatedApproveRequest = TxProcessor.updateDoc2Doc(approveRequest, cud)
      const inputContext = {
        ...execution.context,
        todo: updatedApproveRequest
      }
      const transition = await pickTransition(this.client, execution, transitions, inputContext)
      if (transition === undefined) return
      const result = await getNextStateUserInput(execution, transition, execution.context, inputContext)
      if (result?.changed === true) {
        this.saveToDoInput(preTx, cud, execution, original, result.context)
      }
    }
  }

  private async handleToDoDone (preTx: Array<TxCUD<Doc>>, completions: Execution[], etx: Tx): Promise<void> {
    if (etx._class === core.class.TxUpdateDoc) {
      const cud = etx as TxUpdateDoc<ProcessToDo>
      if (cud.objectClass !== process.class.ProcessToDo) return
      if (cud.operations.doneOn == null) return
      const todo = await this.client.findOne(process.class.ProcessToDo, {
        _id: cud.objectId
      })
      if (todo === undefined) return
      const execution = await this.client.findOne(process.class.Execution, {
        _id: todo.execution
      })
      if (execution === undefined) return
      // Guests submit only the values that differ from the saved context.
      const original = { ...execution.context }

      let results = todo.completionMode === 'all' ? [] : (todo.results ?? [])
      if (results.length > 0) {
        results = await Promise.all(
          results.map(async (r) => {
            if (r.key !== undefined) {
              const _process = this.client.getModel().findObject(execution.process)
              if (_process !== undefined) {
                const attr = this.client.getModel().findAllSync(core.class.Attribute, { name: r.key })[0]
                if (attr?.label !== undefined) {
                  const name = await translate(attr.label, {})
                  return { ...r, name }
                }
              }
            }
            return r
          })
        )
      }

      const context = await requestResult(execution, results, execution.context, todo.description)

      const transitions = this.client.getModel().findAllSync(process.class.Transition, {
        process: execution.process,
        from: execution.currentState,
        trigger: process.trigger.OnToDoClose
      })
      const inputContext = {
        ...(context ?? execution.context),
        todo
      }
      const transition = await pickTransition(this.client, execution, transitions, inputContext)
      if (transition === undefined) {
        if (context !== undefined) this.saveToDoInput(preTx, cud, execution, original, context)
        return
      }
      const finalResult = await getNextStateUserInput(execution, transition, context ?? execution.context, inputContext)
      completions.push(execution)
      if (finalResult?.changed === true) {
        this.saveToDoInput(preTx, cud, execution, original, finalResult.context)
      } else if (context !== undefined) {
        this.saveToDoInput(preTx, cud, execution, original, context)
      }
    }
  }
}
