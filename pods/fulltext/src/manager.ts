/* eslint-disable @typescript-eslint/unbound-method */
import type {
  Doc,
  MeasureContext,
  Space,
  Tx,
  TxCreateDoc,
  TxCUD,
  TxDomainEvent,
  Version,
  WorkspaceInfoWithStatus,
  WorkspaceUuid
} from '@hcengineering/core'
import core, { Hierarchy, systemAccountUuid, TxProcessor, versionToString } from '@hcengineering/core'
import { getAccountClient, getTransactorEndpoint } from '@hcengineering/server-client'
import {
  createContentAdapter,
  QueueTopic,
  QueueWorkspaceEvent,
  workspaceEvents,
  getDeadletterTopic,
  type ConsumerControl,
  type ConsumerHandle,
  type ConsumerMessage,
  type ContentTextAdapter,
  type FullTextAdapter,
  type FulltextListener,
  type PlatformQueue,
  type PlatformQueueProducer,
  type QueueWorkspaceMessage,
  type QueueWorkspaceReindexMessage,
  type StorageAdapter
} from '@hcengineering/server-core'
import { type QueueSourced, type FulltextDBConfiguration } from '@hcengineering/server-indexer'
import { generateToken } from '@hcengineering/server-token'

import { isFulltextUnavailable } from './errors'
import { WorkspaceVersionGate, WorkspaceVersionMismatchError } from './version-gate'
import { WorkspaceIndexer } from './workspace'

const closeTimeout = 5 * 60 * 1000

// A failing reindex request is retried by the queue; after this many attempts it is moved to the dead letter
// topic, so a request failing only for one workspace does not stall reindex of all the others.
const maxFulltextEventAttempts = 5

export class WorkspaceManager {
  indexers = new Map<string, WorkspaceIndexer | Promise<WorkspaceIndexer>>()

  restoring = new Set<WorkspaceUuid>()
  // Workspaces with an unsupported model version are skipped instead of stalling the queue
  versionGate = new WorkspaceVersionGate()
  sysHierarchy = new Hierarchy()

  workspaceConsumer?: ConsumerHandle

  fulltextConsumer?: ConsumerHandle
  txConsumer?: ConsumerHandle
  txDeadLetterProducer?: PlatformQueueProducer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>
  fulltextDeadLetterProducer?: PlatformQueueProducer<QueueWorkspaceMessage>
  // Failed attempts of the fulltext event being processed
  fulltextAttempts = new Map<string, number>()

  constructor (
    readonly ctx: MeasureContext,
    readonly model: Tx[],
    private readonly opt: {
      queue: PlatformQueue
      dbURL: string
      hulylakeUrl: string
      config: FulltextDBConfiguration
      externalStorage: StorageAdapter
      elasticIndexName: string
      serverSecret: string
      accountsUrl: string
      listener?: FulltextListener
    }
  ) {
    for (const tx of model) {
      this.sysHierarchy.tx(tx)
    }
    this.supportedVersion = TxProcessor.createDoc2Doc(
      model.find(
        (it) => TxProcessor.isExtendsCUD(it._class) && (it as TxCUD<Doc>).objectClass === core.class.Version
      ) as TxCreateDoc<Version>
    )
    this.fulltextProducer = this.opt.queue.getProducer<QueueWorkspaceMessage>(this.ctx, QueueTopic.Fulltext)
  }

  shutdownInterval: any

  contentAdapter!: ContentTextAdapter

  fulltextAdapter!: FullTextAdapter

  fulltextProducer!: PlatformQueueProducer<QueueWorkspaceMessage>

  txInformer: any

  supportedVersion: Version

  async startIndexer (): Promise<void> {
    this.contentAdapter = await this.ctx.with('create content adapter', {}, (ctx) =>
      createContentAdapter(this.opt.config.contentAdapters, this.opt.config.defaultContentAdapter)
    )
    this.fulltextAdapter = await this.opt.config.fulltextAdapter.factory(this.opt.config.fulltextAdapter.url)

    let adapterInitialized = false
    while (!adapterInitialized) {
      adapterInitialized = await this.fulltextAdapter.initMapping(this.ctx)
      if (!adapterInitialized) {
        this.ctx.warn('Failed to initialize indexer mapping, retrying in 5 s')
        await new Promise((resolve) => setTimeout(resolve, 5000))
      }
    }

    this.shutdownInterval = setInterval(() => {
      for (const [k, v] of [...this.indexers.entries()]) {
        if (v instanceof Promise) {
          continue
        }
        if (Date.now() - v.lastUpdate > closeTimeout) {
          this.indexers.delete(k)
          void v.close()
        }
      }
    }, closeTimeout) // Every 5 minutes we should close unused indexes.

    this.workspaceConsumer = this.opt.queue.createConsumer<QueueWorkspaceMessage>(
      this.ctx,
      QueueTopic.Workspace,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        await this.processWorkspaceEvent(ctx, msg, control)
      }
    )

    this.fulltextConsumer = this.opt.queue.createConsumer<QueueWorkspaceMessage>(
      this.ctx,
      QueueTopic.Fulltext,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        await this.processFulltextEvent(msg, control)
      }
    )

    let txMessages: number = 0
    this.txConsumer = this.opt.queue.createConsumer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>(
      this.ctx,
      QueueTopic.Tx,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        clearTimeout(this.txInformer)
        this.txInformer = setTimeout(() => {
          this.ctx.info('tx message', { count: txMessages })
          txMessages = 0
        }, 5000)

        txMessages += 1

        await this.processTransactions(msg, control)
      }
    )

    this.txDeadLetterProducer = this.opt.queue.getProducer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>(
      this.ctx,
      getDeadletterTopic(QueueTopic.Tx)
    )
    this.fulltextDeadLetterProducer = this.opt.queue.getProducer<QueueWorkspaceMessage>(
      this.ctx,
      getDeadletterTopic(QueueTopic.Fulltext)
    )
  }

  private async processTransactions (
    m: ConsumerMessage<TxCUD<Doc<Space>> | TxDomainEvent<QueueSourced<Event>>>,
    control: ConsumerControl
  ): Promise<void> {
    try {
      const ws = m.workspace

      let token: string
      try {
        token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
      } catch (err: any) {
        this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
        throw err
      }

      const processed = await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
        await indexer.fulltext.processTransactions(this.ctx, [m.value], control)
      })
      if (!processed) {
        this.versionGate.noteSkipped(ws)
      }
    } catch (err: any) {
      if (await this.isFulltextDown(err, m?.workspace)) {
        // Nothing could be indexed for any workspace, keep the message in the queue until the storage is back
        this.ctx.warn('fulltext storage is not available, transaction will be retried', { workspace: m?.workspace })
        throw err
      }
      if (this.txDeadLetterProducer !== undefined) {
        await this.txDeadLetterProducer.send(this.ctx, m?.workspace ?? 'N/A', [m.value])
      } else {
        this.ctx.error('Could not send failed transaction to dead letter queue - no producer available', { m })
      }
      this.ctx.error('Could not process transactions', { err, m })
    }
  }

  private async processWorkspaceEvent (
    ctx: MeasureContext,
    m: ConsumerMessage<QueueWorkspaceMessage>,
    control: ConsumerControl
  ): Promise<void> {
    const ws = m.workspace
    const mm = m.value

    this.ctx.info('workspace event', { type: mm.type, workspace: ws, restoring: Array.from(this.restoring) })
    let token: string
    try {
      token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
    } catch (err: any) {
      this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
      return
    }

    if (mm.type === QueueWorkspaceEvent.Restoring) {
      this.restoring.add(ws)
      await this.closeWorkspace(ws)
    } else if (
      mm.type === QueueWorkspaceEvent.Created ||
      mm.type === QueueWorkspaceEvent.Restored ||
      mm.type === QueueWorkspaceEvent.FullReindex
    ) {
      if (mm.type === QueueWorkspaceEvent.Restored) {
        this.restoring.delete(ws)
      }

      if (this.restoring.has(ws)) {
        // Ignore fulltext in case of restoring
        return
      }
      this.versionGate.takeDeferred(ws)
      await this.fulltextProducer.send(ctx, ws, [workspaceEvents.fullReindex()])
    } else if (mm.type === QueueWorkspaceEvent.Reindex) {
      // Requested by migrations through the workspace topic, reindex itself is performed by the fulltext consumer
      if (this.restoring.has(ws)) {
        // Full reindex is performed after restore
        return
      }
      await this.fulltextProducer.send(ctx, ws, [mm])
    } else if (
      mm.type === QueueWorkspaceEvent.Deleted ||
      mm.type === QueueWorkspaceEvent.Archived ||
      mm.type === QueueWorkspaceEvent.ClearIndex
    ) {
      const workspaceInfo = await this.getWorkspaceInfo(this.ctx, token)
      if (workspaceInfo !== undefined) {
        await this.fulltextAdapter.clean(
          this.ctx,
          (workspaceInfo.dataId as unknown as WorkspaceUuid) ?? workspaceInfo.uuid
        )
      }
    } else if (mm.type === QueueWorkspaceEvent.Upgraded) {
      this.ctx.warn('Upgraded', this.supportedVersion)
      await this.closeWorkspace(ws)
      this.versionGate.reset(ws)
      if (this.versionGate.takeDeferred(ws)) {
        // Some messages were skipped while the version did not match
        this.ctx.info('schedule reindex of upgraded workspace', { workspace: ws })
        await this.fulltextProducer.send(ctx, ws, [workspaceEvents.fullReindex()])
      }
    }
  }

  private async processFulltextEvent (
    m: ConsumerMessage<QueueWorkspaceMessage>,
    control: ConsumerControl
  ): Promise<void> {
    const key = `${m.workspace}:${JSON.stringify(m.value)}`
    try {
      await this.doProcessFulltextEvent(m, control)
      this.fulltextAttempts.delete(key)
    } catch (err: any) {
      if (await this.isFulltextDown(err, m.workspace)) {
        // Not a problem of the message, the queue will retry it until the fulltext storage is back
        this.ctx.warn('fulltext storage is not available, event will be retried', {
          type: m.value.type,
          workspace: m.workspace
        })
        throw err
      }
      const attempts = (this.fulltextAttempts.get(key) ?? 0) + 1
      if (attempts < maxFulltextEventAttempts) {
        this.fulltextAttempts.set(key, attempts)
        this.ctx.warn('fulltext event failed, will be retried', {
          type: m.value.type,
          workspace: m.workspace,
          attempts,
          err
        })
        throw err
      }
      this.ctx.error('fulltext event failed, moved to dead letter queue, workspace index is incomplete', {
        type: m.value.type,
        workspace: m.workspace,
        attempts,
        err
      })
      if (this.fulltextDeadLetterProducer !== undefined) {
        await this.fulltextDeadLetterProducer.send(this.ctx, m.workspace, [m.value])
      }
      this.fulltextAttempts.delete(key)
    }
  }

  /**
   * A connection error could be caused by a particular request (e.g. a connection reset on a huge document),
   * so the storage is probed before a message is retried without a limit.
   */
  private async isFulltextDown (err: unknown, workspace: WorkspaceUuid): Promise<boolean> {
    if (!isFulltextUnavailable(err)) return false
    try {
      await this.fulltextAdapter.load(this.ctx, workspace, [])
      return false
    } catch {
      return true
    }
  }

  private async doProcessFulltextEvent (
    m: ConsumerMessage<QueueWorkspaceMessage>,
    control: ConsumerControl
  ): Promise<void> {
    const ws = m.workspace
    const mm = m.value

    this.ctx.info('fulltext event', { type: mm.type, workspace: ws, restoring: Array.from(this.restoring) })
    let token: string
    try {
      token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
    } catch (err: any) {
      this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
      return
    }

    if (mm.type === QueueWorkspaceEvent.FullReindex) {
      const processed = await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
        await indexer.dropWorkspace()
        const toIndex = await indexer.getIndexClassess()
        this.ctx.info('reindex starting full', { workspace: ws })
        await this.ctx.with(
          'reindex-workspace',
          {},
          async (ctx) => {
            for (const { domain, classes } of toIndex) {
              try {
                await control.heartbeat()
                await indexer.reindex(ctx, domain, classes, control)
              } catch (err: any) {
                ctx.error('failed to reindex domain', { workspace: ws })
                throw err
              }
            }
          },
          { workspace: ws }
        )
        this.ctx.info('reindex full done', { workspace: ws })
      })
      if (!processed) {
        this.versionGate.noteSkipped(ws)
      }
    } else if (mm.type === QueueWorkspaceEvent.Reindex) {
      const mmd = mm as QueueWorkspaceReindexMessage
      if (!this.restoring.has(ws)) {
        const processed = await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
          try {
            await indexer.reindex(this.ctx, mmd.domain, mmd.classes, control)
          } catch (err: any) {
            this.ctx.error('failed to reindex domain', { workspace: ws })
            throw err
          }
        })
        if (!processed) {
          this.versionGate.noteSkipped(ws)
        }
      }
    }
  }

  public async getWorkspaceInfo (ctx: MeasureContext, token?: string): Promise<WorkspaceInfoWithStatus | undefined> {
    const accountClient = getAccountClient(token)
    try {
      return await accountClient.getWorkspaceInfo(false)
    } catch (err: any) {
      ctx.error('Workspace not available for token', { err })
      return undefined
    }
  }

  async getTransactorAPIEndpoint (token: string): Promise<string | undefined> {
    return (await getTransactorEndpoint(token, 'internal')).replace('wss://', 'https://').replace('ws://', 'http://')
  }

  async createIndexer (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    token: string | undefined
  ): Promise<WorkspaceIndexer> {
    const workspaceInfo = await this.getWorkspaceInfo(ctx, token)
    if (workspaceInfo === undefined) {
      throw new Error('Workspace not found')
    }
    if (
      workspaceInfo.versionMajor !== this.supportedVersion.major ||
      workspaceInfo.versionMinor !== this.supportedVersion.minor ||
      workspaceInfo.versionPatch !== this.supportedVersion.patch
    ) {
      // Do not wait here: topics are consumed sequentially and waiting would stall every other workspace.
      const version = versionToString({
        major: workspaceInfo.versionMajor,
        minor: workspaceInfo.versionMinor,
        patch: workspaceInfo.versionPatch
      })
      const supportedVersion = versionToString(this.supportedVersion)
      if (this.versionGate.markMismatch(workspace, version)) {
        ctx.warn('wrong version, workspace indexing is deferred', {
          workspace,
          version,
          supportedVersion,
          mode: workspaceInfo.mode
        })
      }
      throw new WorkspaceVersionMismatchError(workspace, version, supportedVersion)
    }
    if (this.versionGate.markCompatible(workspace)) {
      ctx.info('schedule reindex of workspace skipped due to version mismatch', { workspace })
      await this.fulltextProducer.send(ctx, workspace, [workspaceEvents.fullReindex()])
    }
    ctx.warn('indexer created', { workspace })
    return await WorkspaceIndexer.create(
      ctx,
      this.model,
      {
        uuid: workspace,
        dataId: workspaceInfo.dataId,
        url: workspaceInfo.url
      },
      this.opt.dbURL,
      this.opt.externalStorage,
      this.fulltextAdapter,
      this.contentAdapter,
      (token) => this.getTransactorAPIEndpoint(token),
      this.opt.listener
    )
  }

  async withIndexer (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    token: string | undefined,
    create: boolean = false,
    op: (indexer: WorkspaceIndexer) => Promise<void>
  ): Promise<boolean> {
    if (this.restoring.has(workspace)) {
      // Do not wait here, it would stall every other workspace. Full reindex is performed after restore.
      return false
    }
    let idx = this.indexers.get(workspace)
    if (idx === undefined && create) {
      if (this.versionGate.isBlocked(workspace)) {
        // Version mismatch was seen recently, skip without asking accounts again
        return false
      }
      idx = this.createIndexer(ctx, workspace, token)
      this.indexers.set(workspace, idx)
    }
    if (idx === undefined) {
      return false
    }
    try {
      if (idx instanceof Promise) {
        idx = await idx
        this.indexers.set(workspace, idx)
      }
    } catch (err: any) {
      this.indexers.delete(workspace)
      if (err instanceof WorkspaceVersionMismatchError) {
        // Workspace is skipped until its version is supported
        return false
      }
      // Let the caller retry or move the message to dead letter queue instead of loosing it silently
      throw err
    }
    if (await idx.doOperation(op)) {
      this.indexers.delete(workspace)
    }
    return true
  }

  async shutdown (deleteTopics: boolean = false): Promise<void> {
    clearInterval(this.shutdownInterval)
    clearTimeout(this.txInformer)
    await this.txConsumer?.close()
    await this.workspaceConsumer?.close()
    await this.fulltextConsumer?.close()
    await this.fulltextProducer.close()

    for (const v of this.indexers.values()) {
      if (v instanceof Promise) {
        const d = await v
        await d.close()
      } else {
        await v.close()
      }
    }
    if (deleteTopics) {
      await this.opt.queue.deleteTopics()
    }
    await this.fulltextAdapter.close()
  }

  async closeWorkspace (workspace: WorkspaceUuid): Promise<void> {
    let idx = this.indexers.get(workspace)
    if (idx !== undefined) {
      if (idx instanceof Promise) {
        idx = await idx
      }
      if (await idx.close()) {
        this.indexers.delete(workspace)
      }
    }
  }
}
