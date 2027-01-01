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

import {
  getClient as getAccountClientRaw,
  isWorkspaceLoginInfo,
  type AccountClient
} from '@hcengineering/account-client'
import { systemAccountUuid, type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import {
  queueEvents,
  QueueMeetingEvent,
  QueueMeetingMessage,
  QueueMeetingUpdateMetadataMessage,
  QueueWebhookMeetingMessage,
  RoomMetadata
} from '@hcengineering/love'
import { QueueTopic, type AuditEvent, type PlatformQueue, type StorageConfig } from '@hcengineering/server-core'
import { decodeToken, generateToken } from '@hcengineering/server-token'
import cors from 'cors'
import express, { type Express, type Request } from 'express'
import { EgressClient, RoomServiceClient, WebhookReceiver, type WebhookEvent } from 'livekit-server-sdk'
import type { LoginInfoLoader } from './auth'
import config from './config'
import { GuestLobby } from './guest-lobby'
import { cacheWorkspaceNames, registerGuestRoutes } from './guest-routes'
import { GuestManager } from './guests'
import { LiveKitPollingService } from './polling'
import { limitByGuestToken, RateLimiter } from './rateLimit'
import { RecordingProcessor } from './recordings'
import { registerMemberRoutes } from './routes'
import { createGuestRoomToken, getRoomName, parseMetadata } from './utils'
import { WebhookProcessor } from './webhook'
import { routeWebhookEvent } from './webhookEvents'
import { WorkspaceClient } from './workspaceClient'

function isValidGuestToken (token: string): boolean {
  try {
    decodeToken(token, true, config.Secret)
    return true
  } catch {
    return false
  }
}

function getAccountClient (token?: string): AccountClient {
  return getAccountClientRaw(config.AccountsURL, token)
}

const getWorkspaceName = cacheWorkspaceNames(async (workspace: WorkspaceUuid): Promise<string> => {
  const token = generateToken(systemAccountUuid, workspace, { service: 'love' })
  return (await getAccountClient(token).getWorkspaceInfo()).name
})

export interface LoveServiceDeps {
  ctx: MeasureContext
  queue: PlatformQueue
  recordAudit: (ctx: MeasureContext, event: AuditEvent) => Promise<void>
  storageConfig?: StorageConfig
  s3storageConfig?: StorageConfig
  getLoginInfo?: LoginInfoLoader
  getWorkspaceName?: (workspace: WorkspaceUuid) => Promise<string>
}

export interface LoveService {
  app: Express
  close: () => void
}

/** The service without its process: endpoints, queue consumers and polling, ready to listen. */
export function createLoveService (deps: LoveServiceDeps): LoveService {
  const { ctx, queue, recordAudit, storageConfig, s3storageConfig } = deps

  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.TrustProxy.length > 0 ? config.TrustProxy : false)
  app.use(cors(config.CorsOrigins.length > 0 ? { origin: config.CorsOrigins } : undefined))
  app.use(express.raw({ type: 'application/webhook+json' }))
  app.use(express.json())

  const roomClient = new RoomServiceClient(config.LiveKitHost, config.ApiKey, config.ApiSecret)
  const egressClient = new EgressClient(config.LiveKitHost, config.ApiKey, config.ApiSecret)
  const getWorkspaceClient = async (workspace: WorkspaceUuid): Promise<WorkspaceClient> =>
    await WorkspaceClient.create(workspace, ctx)

  const guestLobby = new GuestLobby({
    ctx,
    roomClient,
    getWorkspaceClient,
    createRoomToken: createGuestRoomToken,
    recordAudit,
    maxGuests: config.MaxGuests,
    maxWaiting: config.MaxWaitingGuests
  })

  const eventProducer = queue.getProducer<QueueMeetingMessage>(ctx, QueueTopic.LoveQueue)

  const webhookProcessor = new WebhookProcessor(
    ctx,
    roomClient,
    eventProducer,
    egressClient,
    storageConfig,
    s3storageConfig,
    guestLobby
  )

  const recordingProcessor = new RecordingProcessor(
    ctx.newChild('recordings', {}),
    roomClient,
    eventProducer,
    egressClient,
    storageConfig,
    s3storageConfig
  )

  const guestManager = new GuestManager(ctx, roomClient)

  const receivers = [new WebhookReceiver(config.ApiKey, config.ApiSecret)]

  if (config.LiveKitWebhookKey !== '' && config.LiveKitWebhookSecret !== '') {
    receivers.push(new WebhookReceiver(config.LiveKitWebhookKey, config.LiveKitWebhookSecret))
  }

  async function decodeEvent (req: Request): Promise<WebhookEvent> {
    for (const r of receivers) {
      try {
        return await r.receive(req.body, req.get('Authorization'))
      } catch (e) {
        // Ignore
      }
    }
    throw new Error('Failed to decode webhook event with all receivers')
  }

  const eventConsumer = queue.createConsumer(ctx, QueueTopic.LoveQueue, 'love-webhook-producer', async (ctx, msg) => {
    const queueMsg = msg.value as QueueMeetingMessage
    switch (queueMsg.type) {
      case QueueMeetingEvent.webhook: {
        const event = (queueMsg as QueueWebhookMeetingMessage).webhook
        await ctx.with('handle-webhook', {}, () =>
          webhookProcessor.processEvent(event, {
            meetingId: queueMsg.meetingId,
            workspace: msg.workspace
          })
        )
        break
      }
      case QueueMeetingEvent.updateMetadata: {
        const metadataMsg = queueMsg as QueueMeetingUpdateMetadataMessage
        await updateMetadata(ctx, roomClient, metadataMsg.roomName, metadataMsg.metadata)
        break
      }
      case QueueMeetingEvent.started: {
        const wsClient = await WorkspaceClient.create(msg.workspace, ctx)
        const mm = await wsClient.findMeetingById(queueMsg.meetingId)
        if (mm !== undefined && mm.startWithRecording === true) {
          const sysToken = generateToken(systemAccountUuid, msg.workspace, { service: 'love' })
          const wsLoginInfo = await getAccountClient(sysToken).getLoginInfoByToken()
          if (!isWorkspaceLoginInfo(wsLoginInfo)) {
            break
          }
          await recordingProcessor.startRecording(
            getRoomName(msg.workspace, queueMsg.meetingId),
            msg.workspace,
            queueMsg.meetingId,
            wsLoginInfo,
            mm.title
          )
        }
        break
      }
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/webhook', async (req, res) => {
    try {
      const rawEvent: WebhookEvent = await decodeEvent(req)
      const routed = routeWebhookEvent(ctx, rawEvent, config.LiveKitProject)
      if (routed === undefined) return

      const { event, roomName } = routed
      await eventProducer.send(ctx, roomName.workspace, [queueEvents.webhook(roomName.meetingId, event)])
    } catch (e) {
      ctx.error('Failed to process webhook event', { error: e })
    } finally {
      res.status(200).send() // We should always say event is received
    }
  })

  registerMemberRoutes(app, {
    ctx,
    roomClient,
    recordingProcessor,
    eventProducer,
    guestManager,
    guestLobby,
    getWorkspaceClient,
    recordingEnabled: config.RecordingEnabled,
    transcriptionEnabled: config.TranscriptionEnabled,
    projectKey: config.LiveKitProject,
    agents: config.Agents,
    recordAudit,
    getLoginInfo: deps.getLoginInfo
  })

  registerGuestRoutes(app, {
    ctx,
    getWorkspaceClient,
    getWorkspaceName: deps.getWorkspaceName ?? getWorkspaceName,
    guestLobby,
    livekitUrl: config.LiveKitHost,
    openLimiter: new RateLimiter(600, 60 * 1000),
    requestLimiter: new RateLimiter(20, 60 * 1000),
    sessionLimiter: new RateLimiter(120, 60 * 1000)
  })

  // One link is shared by all guests of a meeting and they join at about the same time,
  // so the limits leave room for a large meeting.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/guestInfo', limitByGuestToken(300, 60 * 1000, isValidGuestToken), async (req, res) => {
    await guestManager.handleGuestInfo(req, res)
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.post('/guestJoin', limitByGuestToken(60, 60 * 1000, isValidGuestToken), async (req, res) => {
    await guestManager.handleGuestJoin(req, res)
  })

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  app.get('/checkRecordAvailable', async (_req, res) => {
    if (!config.RecordingEnabled) {
      res.send(false)
      return
    }
    res.send(await checkRecordAvailable(ctx, storageConfig, s3storageConfig))
  })

  app.get('/checkTranscriptionAvailable', (_req, res) => {
    res.send(config.TranscriptionEnabled)
  })

  // Initialize polling service if enabled
  const pollingService = new LiveKitPollingService(
    ctx,
    roomClient,
    { intervalMs: config.PollingIntervalMs, projectKey: config.LiveKitProject },
    guestLobby
  )
  pollingService.start()

  const workspaceConsumer = queue.createConsumer(ctx, QueueTopic.Workspace, 'love-client', async (ctx, msg, queue) => {
    pollingService.addWorkspaceToCheck(msg.workspace)
  })

  const workspaceTxConsumer = queue.createConsumer(ctx, QueueTopic.Tx, 'love-client', async (ctx, msg) => {
    pollingService.addWorkspaceToCheck(msg.workspace)
  })

  ctx.info('LiveKit polling service started', {
    intervalMs: config.PollingIntervalMs,
    projectKey: config.LiveKitProject
  })

  return {
    app,
    close: () => {
      void workspaceConsumer.close()
      void workspaceTxConsumer.close()
      void eventConsumer.close()
      void eventProducer.close()
      pollingService.stop()
      guestLobby.close()
      void WorkspaceClient.closeAll()
    }
  }
}

const checkRecordAvailable = async (
  ctx: MeasureContext,
  storageConfig: StorageConfig | undefined,
  s3storageConfig: StorageConfig | undefined
): Promise<boolean> => {
  if (storageConfig !== undefined && storageConfig.kind === 's3') return true
  if (storageConfig !== undefined && storageConfig.kind === 'datalake' && s3storageConfig !== undefined) return true
  ctx.error('NO S3 storage config storage:', {
    storageConfig: storageConfig?.kind,
    s3storageConfig: s3storageConfig?.kind
  })
  return false
}

async function updateMetadata (
  ctx: MeasureContext,
  roomClient: RoomServiceClient,
  roomName: string,
  metadata: Partial<RoomMetadata>
): Promise<void> {
  const room = (await roomClient.listRooms([roomName]))[0]
  if (room === undefined) {
    ctx.warn(`Cannot update metadata: room "${roomName}" does not exist`)
    return
  }
  const currentMetadata = parseMetadata(room.metadata)

  await roomClient.updateRoomMetadata(roomName, JSON.stringify({ ...currentMetadata, ...metadata }))
}
