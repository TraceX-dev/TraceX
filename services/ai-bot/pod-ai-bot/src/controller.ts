//
// Copyright © 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX.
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

import { isWorkspaceLoginInfo } from '@hcengineering/account-client'
import {
  AIEventRequest,
  ConnectMeetingRequest,
  DisconnectMeetingRequest,
  IdentityResponse,
  PersonMessage,
  PostTranscriptRequest,
  SummarizeMessagesRequest,
  SummarizeMessagesResponse,
  TranslateRequest,
  TranslateResponse
} from '@hcengineering/ai-bot'
import core, {
  AccountUuid,
  MeasureContext,
  PersonId,
  Ref,
  SocialId,
  SortingOrder,
  toIdMap,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import { Room } from '@hcengineering/love'
import { getClient as getCollaboratorClient } from '@hcengineering/collaborator-client'
import { getAccountClient } from '@hcengineering/server-client'
import { generateToken } from '@hcengineering/server-token'
import { htmlToMarkup, jsonToHTML, jsonToMarkup, markupToJSON } from '@hcengineering/text'
import { markdownToMarkup, markupToMarkdown } from '@hcengineering/text-markdown'

import chunter from '@hcengineering/chunter'
import { StorageAdapter } from '@hcengineering/server-core'
import { buildStorageFromConfig, storageConfigFromEnv } from '@hcengineering/server-storage'
import config from './config'
import { createProviders } from './providers'
import { type LLMProvider } from './providers/types'
import { DefaultLLMService, type LLMService } from './services'
import { BlobMemoryStorage } from './storage'
import { createLlmTool } from './tools/llmTool'
import { registerLlmTools } from './tools'
import { tryAssignToWorkspace } from './utils/account'
import { WorkspaceClient } from './workspace/workspaceClient'
import contact, { Contact, getName, SocialIdentityRef } from '@hcengineering/contact'
import { LoggingLLMService } from './services/llmService'
import { LRUCache } from 'lru-cache'

const CLOSE_INTERVAL_MS = 10 * 60 * 1000 // 10 minutes

// Workspace `Up` events are emitted by the transactor every time a workspace is opened (including when the bot
// itself opens it), so after any restart the queue holds a burst of them for every workspace. They are used only to
// run the one-time bot setup (employee, name, avatar), so they are deduplicated and the client opened for them is
// released quickly instead of being kept for CLOSE_INTERVAL_MS. Concurrency is bounded by the queue consumer itself:
// it handles one message at a time and `warmup` resolves only after the client is fully initialized.
export const WARMUP_CLOSE_MS = 15 * 1000
export const WARMUP_DEDUP_MS = 60 * 60 * 1000 // 1 hour

export class AIControl {
  private readonly workspaces: Map<WorkspaceUuid, WorkspaceClient> = new Map<WorkspaceUuid, WorkspaceClient>()
  private readonly closeWorkspaceTimeouts: Map<WorkspaceUuid, NodeJS.Timeout> = new Map<WorkspaceUuid, NodeJS.Timeout>()
  private readonly connectingWorkspaces = new Map<WorkspaceUuid, Promise<void>>()
  private readonly warmedUpWorkspaces = new LRUCache<WorkspaceUuid, true>({ max: 100000, ttl: WARMUP_DEDUP_MS })

  readonly storageAdapter: StorageAdapter

  private readonly providers: Map<string, LLMProvider>
  private readonly llmService: LLMService

  constructor (
    readonly personUuid: AccountUuid,
    readonly socialIds: SocialId[],
    private readonly ctx: MeasureContext
  ) {
    this.providers = createProviders()
    const primaryConfig = config.Llm[0]
    if (primaryConfig === undefined) {
      throw new Error('No LLM providers configured')
    }
    const primaryProvider = this.providers.get(primaryConfig.id)
    if (primaryProvider === undefined) {
      throw new Error(`LLM provider '${primaryConfig.id}' not found`)
    }
    this.llmService = new LoggingLLMService(new DefaultLLMService(primaryProvider, { maxToolRounds: 10 }))

    // Register LLM-backed tools
    for (const llmConfig of config.Llm) {
      if (llmConfig.tools !== undefined && llmConfig.tools.length > 0) {
        const provider = this.providers.get(llmConfig.id)
        if (provider === undefined) continue

        const tools = llmConfig.tools.map((toolConfig) =>
          createLlmTool({
            name: toolConfig.name,
            description: toolConfig.description,
            systemPrompt: toolConfig.systemPrompt,
            outputSchema: toolConfig.outputSchema,
            provider
          })
        )
        registerLlmTools(tools)
      }
    }

    this.storageAdapter = buildStorageFromConfig(storageConfigFromEnv())
  }

  async closeWorkspaceClient (workspace: WorkspaceUuid): Promise<void> {
    const timeoutId = this.closeWorkspaceTimeouts.get(workspace)

    if (timeoutId !== undefined) {
      clearTimeout(timeoutId)
      this.closeWorkspaceTimeouts.delete(workspace)
    }

    const client = this.workspaces.get(workspace)

    if (client !== undefined) {
      if (client.canClose()) {
        await client.close()
        this.workspaces.delete(workspace)
      } else {
        this.updateClearInterval(workspace)
      }
    }
    this.connectingWorkspaces.delete(workspace)
  }

  updateClearInterval (workspace: WorkspaceUuid, closeAfterMs: number = CLOSE_INTERVAL_MS): void {
    const newTimeoutId = setTimeout(() => {
      void this.closeWorkspaceClient(workspace)
    }, closeAfterMs)

    this.closeWorkspaceTimeouts.set(workspace, newTimeoutId)
  }

  async createWorkspaceClient (workspace: WorkspaceUuid): Promise<WorkspaceClient | undefined> {
    const isAssigned = await tryAssignToWorkspace(workspace, this.ctx)

    if (!isAssigned) {
      this.ctx.error('Cannot assign to workspace', { workspace })
      return
    }

    const token = generateToken(this.personUuid, workspace, { service: 'aibot' })
    const wsLoginInfo = await getAccountClient(token).getLoginInfoByToken()

    if (!isWorkspaceLoginInfo(wsLoginInfo)) {
      this.ctx.error('Invalid workspace login info', { workspace, wsLoginInfo })
      return
    }

    const wsIds: WorkspaceIds = {
      uuid: wsLoginInfo.workspace,
      url: wsLoginInfo.workspaceUrl,
      dataId: wsLoginInfo.workspaceDataId
    }

    this.ctx.info('Listen workspace: ', { workspace })

    const ref: { clientPromise?: Promise<any> } = {}

    const memoryStorage = new BlobMemoryStorage(this.storageAdapter, this.ctx, wsIds, () => {
      if (ref.clientPromise === undefined) {
        throw new Error('WorkspaceClient not initialized yet')
      }
      return ref.clientPromise
    })

    const collaborator = getCollaboratorClient(workspace, token, config.CollaboratorURL)
    const wsClient = new WorkspaceClient(
      this.storageAdapter,
      collaborator,
      wsLoginInfo.endpoint,
      token,
      wsIds,
      this.personUuid,
      this.socialIds,
      this.ctx.newChild('create-workspace', {}, { span: false }),
      this.llmService,
      memoryStorage
    )

    ref.clientPromise = wsClient.clientPromise

    return wsClient
  }

  async initWorkspaceClient (workspace: WorkspaceUuid, closeAfterMs: number = CLOSE_INTERVAL_MS): Promise<void> {
    if (this.connectingWorkspaces.has(workspace)) {
      return await this.connectingWorkspaces.get(workspace)
    }

    const initPromise = (async () => {
      try {
        if (!this.workspaces.has(workspace)) {
          const client = await this.createWorkspaceClient(workspace)
          if (client === undefined) {
            return
          }
          this.workspaces.set(workspace, client)
        }

        const timeoutId = this.closeWorkspaceTimeouts.get(workspace)
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId)
        }

        this.updateClearInterval(workspace, closeAfterMs)
      } finally {
        this.connectingWorkspaces.delete(workspace)
      }
    })()

    this.connectingWorkspaces.set(workspace, initPromise)

    await initPromise
  }

  async close (): Promise<void> {
    await this.storageAdapter.close()
    for (const workspace of this.workspaces.values()) {
      await workspace.close()
    }
    for (const timeoutId of this.closeWorkspaceTimeouts.values()) {
      clearTimeout(timeoutId)
    }
    this.workspaces.clear()
  }

  async getWorkspaceClient (workspace: WorkspaceUuid): Promise<WorkspaceClient | undefined> {
    await this.initWorkspaceClient(workspace)

    return this.workspaces.get(workspace)
  }

  async translate (workspace: WorkspaceUuid, req: TranslateRequest): Promise<TranslateResponse | undefined> {
    const html = jsonToHTML(markupToJSON(req.text))
    const result = await this.llmService.translateHtml(this.ctx, workspace, html, req.lang)
    const text = result.text !== undefined ? htmlToMarkup(result.text) : req.text
    return {
      text,
      lang: req.lang
    }
  }

  async summarizeMessages (
    workspace: WorkspaceUuid,
    req: SummarizeMessagesRequest
  ): Promise<SummarizeMessagesResponse | undefined> {
    if (req.target === undefined || req.targetClass === undefined) return

    const wsClient = await this.getWorkspaceClient(workspace)
    if (wsClient === undefined) return

    const client = await wsClient.clientPromise
    if (client === undefined) return

    const target = await client.findOne(req.targetClass, { _id: req.target })
    if (target === undefined) return

    const messages = await client.findAll(
      chunter.class.ChatMessage,
      {
        attachedTo: target._id,
        collection: { $in: ['messages', 'transcription'] }
      },
      {
        sort: { createdOn: SortingOrder.Ascending },
        limit: 5000
      }
    )

    const personIds = new Set<PersonId>()
    for (const m of messages) {
      if (m.createdBy !== undefined) personIds.add(m.createdBy)
    }
    const identities = await client.findAll(contact.class.SocialIdentity, {
      _id: { $in: Array.from(personIds) as SocialIdentityRef[] }
    })
    const contacts = await client.findAll(contact.class.Contact, { _id: { $in: identities.map((i) => i.attachedTo) } })
    const contactById = toIdMap(contacts)
    const contactByPersonId = new Map<PersonId, Contact>()
    for (const identity of identities) {
      const contact = contactById.get(identity.attachedTo)
      if (contact !== undefined) contactByPersonId.set(identity._id, contact)
    }

    const messagesToSummarize: PersonMessage[] = []

    for (const m of messages) {
      const author = m.createdBy
      if (author === undefined) continue

      const contact = contactByPersonId.get(author)
      if (contact === undefined) continue

      const personName = getName(client.getHierarchy(), contact)
      const text = markupToMarkdown(markupToJSON(m.message))

      const lastPiece = messagesToSummarize[messagesToSummarize.length - 1]
      if (lastPiece?.personRef === contact._id) {
        lastPiece.text += (m.collection === 'transcription' ? ' ' : '\n') + text
      } else {
        messagesToSummarize.push({
          personRef: contact._id,
          personName,
          time: m.createdOn ?? 0,
          text
        })
      }
    }

    const result = await this.llmService.summarizeMessages(this.ctx, workspace, messagesToSummarize, req.lang)
    if (result.text === undefined) return

    const summaryMarkup = jsonToMarkup(markdownToMarkup(result.text))

    const lastMessage = await client.findOne(
      chunter.class.ChatMessage,
      {
        attachedTo: target._id,
        collection: { $in: ['messages', 'transcription', 'summary'] }
      },
      {
        sort: { createdOn: SortingOrder.Descending },
        limit: 1
      }
    )

    const op = client.apply(undefined, 'AISummarizeMessagesRequestEvent')

    if (lastMessage?.collection === 'summary' && lastMessage.createdBy === client.user) {
      await op.update(lastMessage, { message: summaryMarkup, editedOn: Date.now() })
    } else {
      await op.addCollection(chunter.class.ChatMessage, core.space.Workspace, target._id, target._class, 'summary', {
        message: summaryMarkup
      })
    }
    await op.commit()

    return {
      text: summaryMarkup,
      lang: req.lang
    }
  }

  async processEvent (workspace: WorkspaceUuid, events: AIEventRequest[]): Promise<void> {
    for (const event of events) {
      const wsClient = await this.getWorkspaceClient(workspace)
      if (wsClient === undefined) {
        this.ctx.warn('No workspace client for event, skipping', { workspace })
        continue
      }
      try {
        await this.ctx.with('processMessageEvent', {}, (ctx) => wsClient.processMessageEvent(ctx, event))
      } catch (e: any) {
        this.ctx.error('Failed to process message event', {
          workspace,
          user: event.user,
          objectId: event.objectId,
          error: e.message ?? String(e),
          stack: e.stack
        })
      }
    }
  }

  async connect (workspace: WorkspaceUuid): Promise<void> {
    await this.initWorkspaceClient(workspace)
  }

  /**
   * Handles a workspace `Up` event: makes sure the bot is set up in the workspace.
   * Resolves only after the client is fully initialized, so the queue consumer gets backpressure
   * instead of opening every workspace at once.
   */
  async warmup (workspace: WorkspaceUuid): Promise<void> {
    if (this.warmedUpWorkspaces.has(workspace)) return

    // A client opened (or being opened) for a real request keeps its normal lifetime;
    // only a client opened by the warmup itself is released quickly.
    const existed = this.workspaces.has(workspace) || this.connectingWorkspaces.has(workspace)
    await this.initWorkspaceClient(workspace, existed ? CLOSE_INTERVAL_MS : WARMUP_CLOSE_MS)

    const client = this.workspaces.get(workspace)
    if (client === undefined) return

    try {
      await client.clientPromise
    } catch (err: any) {
      // Drop the broken client so the next event or request can retry from scratch.
      if (this.workspaces.get(workspace) === client) {
        this.workspaces.delete(workspace)
        const timeoutId = this.closeWorkspaceTimeouts.get(workspace)
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId)
          this.closeWorkspaceTimeouts.delete(workspace)
        }
      }
      throw err
    }
    // Marked only after setup actually succeeded, so a failed init is retried on the next event.
    this.warmedUpWorkspaces.set(workspace, true)
  }

  async loveConnect (workspace: WorkspaceUuid, request: ConnectMeetingRequest): Promise<void> {
    const wsClient = await this.getWorkspaceClient(workspace)
    if (wsClient === undefined) return

    await wsClient.loveConnect(request)
  }

  async loveDisconnect (workspace: WorkspaceUuid, request: DisconnectMeetingRequest): Promise<void> {
    const wsClient = await this.getWorkspaceClient(workspace)
    if (wsClient === undefined) return

    await wsClient.loveDisconnect(request)
  }

  async getLoveIdentity (roomName: string): Promise<IdentityResponse | undefined> {
    const parsed = roomName.split('_')
    const workspace = parsed[0] as WorkspaceUuid

    if (workspace === null) return

    const wsClient = await this.getWorkspaceClient(workspace)
    if (wsClient === undefined) {
      this.ctx.error('Workspace not found', { workspace })
      return
    }

    return await wsClient.getLoveIdentity()
  }

  async processLoveTranscript (request: PostTranscriptRequest): Promise<void> {
    const parsed = request.roomName.split('_')
    const workspace = parsed[0] as WorkspaceUuid | undefined
    const roomId = parsed[parsed.length - 1] as Ref<Room> | undefined

    if (workspace == null || roomId == null) return

    const wsClient = await this.getWorkspaceClient(workspace)
    if (wsClient === undefined) return

    await wsClient.processLoveTranscript(request.transcript, request.participant, roomId)
  }
}
