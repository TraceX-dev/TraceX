//
// Copyright © 2023 Hardcore Engineering Inc.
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
import { Analytics } from '@hcengineering/analytics'
import {
  generateId,
  platformNow,
  safeHttpLogFormat,
  systemAccountUuid,
  type MeasureContext,
  type Tx,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import { UNAUTHORIZED, errorToStatus } from '@hcengineering/platform'
import { RPCHandler, type Response } from '@hcengineering/rpc'
import {
  doSessionOp,
  getFile,
  getFileRange,
  getStatistics,
  processRequest,
  wipeStatistics,
  type BlobResponse,
  type WebsocketData
} from '@hcengineering/server'
import {
  LOGGING_ENABLED,
  pingConst,
  pongConst,
  type ConnectionSocket,
  type SessionManager,
  type StorageAdapter
} from '@hcengineering/server-core'
import { decodeToken, type Token } from '@hcengineering/server-token'
import 'bufferutil'
import cors from 'cors'
import express, { type Response as ExpressResponse, type NextFunction, type Request } from 'express'
import http, { type IncomingMessage } from 'http'
import morgan from 'morgan'
import { type Socket } from 'net'
import os from 'os'
import { compress } from 'snappy'
import 'utf-8-validate'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { registerRPC } from './rpc'
import { retrieveJson } from './utils'

const MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB limit

const KEEP_ALIVE_TIMEOUT = 5 // seconds
const KEEP_ALIVE_MAX = 1000
const KEEP_ALIVE_HEADERS = {
  Connection: 'keep-alive',
  'Keep-Alive': `timeout=${KEEP_ALIVE_TIMEOUT}, max=${KEEP_ALIVE_MAX}`
}

export type RequestHandler = (req: Request, res: ExpressResponse, next?: NextFunction) => Promise<void>

const catchError = (fn: RequestHandler) => (req: Request, res: ExpressResponse, next: NextFunction) => {
  void (async () => {
    try {
      await fn(req, res, next)
    } catch (err: unknown) {
      next(err)
    }
  })()
}

let profiling = false
const rpcHandler = new RPCHandler()

const backpressureSize = 100 * 1024
// Safety net in case a 'drain' is missed; also bounds how long we keep waiting on a dead socket.
const backpressurePollInterval = 250

/**
 * Resolves when the underlying socket has flushed its write buffer, was closed, or after
 * backpressurePollInterval. Used instead of spinning on setImmediate, which kept one
 * core busy for as long as a slow client was receiving a large response.
 * @internal
 */
export async function waitSocketDrain (ws: WebSocket): Promise<void> {
  const socket: Socket | null | undefined = (ws as any)._socket
  await new Promise<void>((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      socket?.off('drain', done)
      socket?.off('close', done)
      ws.off('close', done)
      resolve()
    }
    const timer = setTimeout(done, backpressurePollInterval)
    timer.unref()
    socket?.once('drain', done)
    socket?.once('close', done)
    ws.once('close', done)
  })
}
/**
 * @public
 * @param port -
 * @param host -
 */
export function startHttpServer (
  ctx: MeasureContext,
  sessions: SessionManager,
  port: number,
  accountsUrl: string,
  externalStorage: StorageAdapter
): () => Promise<void> {
  function getAccountClient (token?: string): AccountClient {
    return getAccountClientRaw(accountsUrl, token)
  }

  async function getWorkspaceIds (token: string): Promise<WorkspaceIds> {
    const wsLoginInfo = await getAccountClient(token).getLoginInfoByToken()

    if (!isWorkspaceLoginInfo(wsLoginInfo)) {
      throw new Error('Invalid workspace login info by token')
    }

    return {
      uuid: wsLoginInfo.workspace,
      dataId: wsLoginInfo.workspaceDataId,
      url: wsLoginInfo.workspaceUrl
    }
  }

  if (LOGGING_ENABLED) {
    ctx.info('starting server on', {
      port,
      accountsUrl,
      parallel: os.availableParallelism()
    })
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(cors())

  const childLogger = ctx.logger.childLogger?.('requests', {
    enableConsole: 'true'
  })
  const requests = ctx.newChild('requests', {}, { logger: childLogger, span: false })

  class MyStream {
    write (text: string): void {
      requests.info(text)
    }
  }

  const myStream = new MyStream()

  app.use(morgan(safeHttpLogFormat, { stream: myStream }))

  const getUsers = (): any => Array.from(sessions.sessions.entries()).map(([k, v]) => v.session.getUser())

  app.get('/api/v1/version', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      Connection: 'keep-alive',
      'keep-alive': 'timeout=5, max=1000'
    })
    res.end(
      JSON.stringify({
        version: process.env.MODEL_VERSION
      })
    )
  })

  app.get('/api/v1/health', (req, res) => {
    try {
      const status = sessions.checkHealth()
      const code = status === 'unhealthy' ? 503 : 200
      res.status(code).send(status)
    } catch (err: any) {
      Analytics.handleError(err)
      ctx.error('error', { err })
      res.writeHead(404, {})
      res.end()
    }
  })

  app.get('/api/v1/statistics', (req, res) => {
    try {
      const token = (req.query.token as string) ?? (req.headers.authorization ?? '').split(' ')[1]
      const payload = decodeToken(token)
      const admin = payload.extra?.admin === 'true'
      const jsonData = {
        ...getStatistics(ctx, sessions, admin),
        ...(admin ? { users: getUsers() } : {}),
        admin,
        profiling
      }
      const json = JSON.stringify(jsonData)
      res.writeHead(200, {
        'Content-Type': 'application/json',
        Connection: 'keep-alive',
        'keep-alive': 'timeout=5, max=1000'
      })
      res.end(json)
    } catch (err: any) {
      Analytics.handleError(err)
      ctx.error('error', { err })
      res.writeHead(404, {})
      res.end()
    }
  })

  app.get('/api/v1/profiling', (req, res) => {
    try {
      const token = (req.query.token as string) ?? (req.headers.authorization ?? '').split(' ')[1]
      decodeToken(token)
      const jsonData = {
        profiling
      }
      const json = JSON.stringify(jsonData)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(json)
    } catch (err: any) {
      Analytics.handleError(err)
      ctx.error('error', { err })
      res.writeHead(404, {})
      res.end()
    }
  })
  app.put('/api/v1/manage', (req, res) => {
    try {
      const token = (req.query.token as string) ?? (req.headers.authorization ?? '').split(' ')[1]
      const payload = decodeToken(token)

      if (payload.extra?.admin !== 'true' && payload.account !== systemAccountUuid) {
        console.warn('Non admin attempt to maintenance action', { payload })
        res.writeHead(404, {})
        res.end()
        return
      }

      const operation = req.query.operation

      switch (operation) {
        case 'maintenance': {
          void retrieveJson(req).then((message) => {
            const timeMinutes = parseInt((req.query.timeout as string) ?? '5')
            sessions.scheduleMaintenance(timeMinutes, message)

            res.writeHead(200)
            res.end()
          })
          return
        }
        case 'wipe-statistics': {
          wipeStatistics(ctx)

          res.writeHead(200)
          res.end()
          return
        }
        case 'profile-start': {
          ctx.warn(
            '---------------------------------------------PROFILING SESSION STARTED---------------------------------------------'
          )
          profiling = true
          sessions.profiling?.start()

          res.writeHead(200)
          res.end()
          return
        }
        case 'profile-stop': {
          profiling = false
          if (sessions.profiling?.stop != null) {
            void sessions.profiling
              .stop()
              .then((profile) => {
                ctx.warn(
                  '---------------------------------------------PROFILING SESSION STOPPED---------------------------------------------',
                  {}
                )
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(profile ?? '{ error: "no profiling" }')
              })
              .catch((err) => {
                ctx.error('error', { err })
                res.writeHead(500)
                res.end()
              })
          } else {
            res.writeHead(404)
            res.end()
          }

          return
        }
        case 'force-maintenance': {
          const wsId = req.query.wsId as WorkspaceUuid
          void sessions.forceMaintenance(ctx, wsId ?? payload.workspace).catch((err) => {
            ctx.error('error', { err })
          })
          res.writeHead(200)
          res.end()
          return
        }
        case 'force-close': {
          const wsId = req.query.wsId as WorkspaceUuid
          void sessions.forceClose(wsId ?? payload.workspace).catch((err) => {
            ctx.error('error', { err })
          })
          res.writeHead(200)
          res.end()
          return
        }
        case 'reboot': {
          process.exit(0)
        }
      }

      res.writeHead(404, {})
      res.end()
    } catch (err: any) {
      Analytics.handleError(err)
      ctx.error('error', { err })
      res.writeHead(404, {})
      res.end()
    }
  })

  app.put(
    '/api/v1/blob',
    catchError(async (req, res) => {
      try {
        const authHeader = req.headers.authorization
        if (authHeader === undefined) {
          res.status(401).end(JSON.stringify({ error: 'Unauthorized' }))
          return
        }

        const token = authHeader.split(' ')[1]
        const wsIds = await getWorkspaceIds(token)

        if (wsIds.uuid == null) {
          res.status(403).end(JSON.stringify({ error: 'No workspace found' }))
          return
        }

        const name = req.query.name as string
        const contentType = req.query.contentType as string
        const size = parseInt((req.query.size as string) ?? '-1')

        if (size > MAX_FILE_SIZE) {
          res.writeHead(413, { 'Content-Type': 'application/json', ...KEEP_ALIVE_HEADERS })
          res.end(JSON.stringify({ error: 'File too large' }))
          return
        }
        if (Number.isNaN(size)) {
          ctx.error('/api/v1/blob put error', {
            message: 'invalid NaN file size',
            name,
            workspace: wsIds.uuid
          })
          res.writeHead(404, { ...KEEP_ALIVE_HEADERS })
          res.end()
          return
        }
        await ctx.with(
          'storage upload',
          {},
          async (ctx) => {
            await externalStorage.put(
              ctx,
              wsIds,
              name,
              size === 0 ? '' : req,
              contentType,
              size !== -1 ? size : undefined
            )
            res.writeHead(200, {
              ...KEEP_ALIVE_HEADERS,
              'Cache-Control': 'no-cache'
            })
            res.end(JSON.stringify({ success: true }))
          },
          { contentType, workspace: wsIds.uuid }
        )
      } catch (err: any) {
        Analytics.handleError(err)
        ctx.error('/api/v1/blob put error', { err })
        res.writeHead(200, {
          ...KEEP_ALIVE_HEADERS,
          'content-type': 'application/json'
        })
        res.end(JSON.stringify({ error: err.message }))
      }
    })
  )

  app.get(
    '/api/v1/blob',
    catchError(async (req, res) => {
      try {
        const authHeader = req.headers.authorization
        if (authHeader === undefined) {
          res.status(401).send({ error: 'Unauthorized' })
          return
        }

        const token = authHeader.split(' ')[1]
        const wsIds = await getWorkspaceIds(token)

        if (wsIds.uuid == null) {
          res.status(403).send({ error: 'No workspace found' })
        }

        const name = req.query.name as string

        const range = req.headers.range
        if (range !== undefined) {
          ctx
            .with('file-range', {}, (ctx) => getFileRange(ctx, range, externalStorage, wsIds, name, wrapRes(res)), {
              workspace: wsIds.uuid
            })
            .catch((err) => {
              Analytics.handleError(err)
              ctx.error('/api/v1/blob get error', { err })
              res.writeHead(404, {})
              res.end()
            })
        } else {
          void getFile(ctx, externalStorage, wsIds, name, wrapRes(res)).catch((err) => {
            Analytics.handleError(err)
            ctx.error('/api/v1/blob get error', { err })
            res.writeHead(404, {})
            res.end()
          })
        }
      } catch (err: any) {
        Analytics.handleError(err)
        ctx.error('/api/v1/blob get error', { err })
      }
    })
  )

  registerRPC(app, sessions, ctx, accountsUrl)

  app.put('/api/v1/broadcast', (req, res) => {
    try {
      const token = (req.query.token as string) ?? (req.headers.authorization ?? '').split(' ')[1]
      const decoded = decodeToken(token)

      const ws = req.query.workspace as WorkspaceUuid
      if (ws !== decoded.workspace) {
        ctx.warn('Attempt to broadcast to wrong workspace', { workspace: ws, account: decoded.account })
        res.status(403).send({})
        return
      }

      if (decodeToken(token).account !== systemAccountUuid) {
        ctx.warn('Attempt to broadcast from non system account', { workspace: ws, account: decoded.account })
        res.status(403).send({})
        return
      }

      // push the data to body
      void retrieveJson(req)
        .then((data) => {
          if (Array.isArray(data)) {
            sessions.broadcastAll(ctx, ws, data as Tx[])
          } else {
            sessions.broadcastAll(ctx, ws, [data])
          }
          res.end()
        })
        .catch((err) => {
          ctx.error('JSON parse error', { err })
          res.writeHead(400, {})
          res.end()
        })
    } catch (err: any) {
      Analytics.handleError(err)
      ctx.error('error', { err })
      res.writeHead(404, {})
      res.end()
    }
  })

  const httpServer = http.createServer(app)
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    skipUTF8Validation: true,
    maxPayload: 250 * 1024 * 1024,
    clientTracking: false // We do not need to track clients inside clients.
  })
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  const handleConnection = async (
    ws: WebSocket,
    request: IncomingMessage,
    token: Token,
    rawToken: string,
    sessionId?: string
  ): Promise<void> => {
    const data = {
      remoteAddress: request.socket.remoteAddress ?? '',
      userAgent: request.headers['user-agent'] ?? '',
      language: request.headers['accept-language'] ?? '',
      account: token.account,
      mode: token.extra?.mode,
      model: token.extra?.model
    }
    const cs: ConnectionSocket = createWebsocketClientSocket(ws, data)

    const webSocketData: WebsocketData = {
      connectionSocket: cs,
      payload: token,
      token: rawToken,
      session: sessions.addSession(ctx, cs, token, rawToken, sessionId),
      url: ''
    }

    if (webSocketData.session instanceof Promise) {
      void webSocketData.session.then((s) => {
        if ('error' in s) {
          void cs.send(
            ctx,
            {
              id: -1,
              error: errorToStatus(s.error),
              terminate: s.terminate
            },
            false,
            false
          )
          // No connection to account service, retry from client.
          setTimeout(() => {
            cs.close()
          }, 1000)
        }
        if ('upgrade' in s) {
          void cs
            .send(ctx, { id: -1, result: { state: 'upgrading', stats: (s as any).upgradeInfo } }, false, false)
            .then(() => {
              cs.close()
            })
        }
      })
      void webSocketData.session.catch((err) => {
        ctx.error('unexpected error in websocket', { err })
      })
    }

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    ws.on('message', (msg: RawData) => {
      try {
        let buff: Buffer | undefined
        if (msg instanceof Buffer) {
          buff = msg
        } else if (Array.isArray(msg)) {
          buff = Buffer.concat(msg)
        }
        if (buff !== undefined) {
          doSessionOp(
            ctx,
            webSocketData,
            (s, buff) => {
              s.context.counter('server-receive-data', buff?.length ?? 0)
              processRequest(s.session, cs, s.context, s.workspaceId, buff, sessions)
            },
            buff
          )
        }
      } catch (err: any) {
        Analytics.handleError(err)
        if (LOGGING_ENABLED) {
          ctx.error('message error', { err })
        }
      }
    })
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    ws.on('close', (code: number, reason: Buffer) => {
      doSessionOp(
        ctx,
        webSocketData,
        (s) => {
          if (!(s.session.workspaceClosed ?? false)) {
            // remove session after 1seconds, give a time to reconnect.
            void sessions.close(ctx, cs, token.workspace)
          }
        },
        Buffer.from('')
      )
    })

    ws.on('error', (err) => {
      doSessionOp(
        ctx,
        webSocketData,
        (s) => {
          ctx.error('error', { err, user: s.session.getUser() })
          if (!(s.session.workspaceClosed ?? false)) {
            // remove session after 1seconds, give a time to reconnect.
            void sessions.close(ctx, cs, token.workspace)
          }
        },
        Buffer.from('')
      )
    })
  }
  wss.on('connection', handleConnection as any)

  httpServer.on('upgrade', (request: IncomingMessage, socket: any, head: Buffer) => {
    const url = new URL('http://localhost' + (request.url ?? ''))
    const token = url.pathname.substring(1)

    try {
      const payload = decodeToken(token ?? '')
      const sessionId = url.searchParams.get('sessionId')

      wss.handleUpgrade(request, socket, head, (ws) => {
        void handleConnection(ws, request, payload, token, sessionId ?? undefined)
      })
    } catch (err: any) {
      Analytics.handleError(err)
      if (LOGGING_ENABLED) {
        ctx.error('invalid token', err)
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const resp: Response<any> = {
          id: -1,
          error: UNAUTHORIZED,
          result: 'hello'
        }
        ws.send(rpcHandler.serialize(resp, false), { binary: false })
        ws.onmessage = (msg) => {
          const resp: Response<any> = {
            error: UNAUTHORIZED
          }
          ws.send(rpcHandler.serialize(resp, false), { binary: false })
        }
      })
    }
  })
  httpServer.on('error', (err) => {
    if (LOGGING_ENABLED) {
      ctx.error('server error', err)
    }
  })

  httpServer.listen(port)
  return async () => {
    await sessions.closeWorkspaces(ctx)
    await new Promise<void>((resolve, reject) => {
      wss.close((err) => {
        if (err != null) {
          reject(err)
        }
        resolve()
      })
    })
    await new Promise<void>((resolve, reject) =>
      httpServer.close((err) => {
        if (err != null) {
          reject(err)
        }
        resolve()
      })
    )
  }
}
/**
 * @internal
 */
export function createWebsocketClientSocket (
  ws: WebSocket,
  data: {
    remoteAddress: string
    userAgent: string
    language: string
    account: string
    mode: any
    model: any
  }
): ConnectionSocket {
  let draining: Promise<void> | undefined
  let sendQueue: Promise<void> = Promise.resolve()
  const cs: ConnectionSocket = {
    id: generateId(),
    isClosed: false,
    close: () => {
      cs.isClosed = true
      ws.close()
      ws.terminate()
    },
    isBackpressure: () => ws.bufferedAmount > backpressureSize,
    backpressure: async (ctx) => {
      if (ws.bufferedAmount < backpressureSize) {
        return
      }
      await ctx.with('backpressure', {}, async () => {
        while (ws.bufferedAmount > backpressureSize && ws.readyState === ws.OPEN && !cs.isClosed) {
          // One shared wait per socket: every request pending on this socket awaits the same promise.
          draining ??= waitSocketDrain(ws).finally(() => {
            draining = undefined
          })
          await draining
        }
      })
    },
    checkState: () => {
      if (ws.readyState === ws.CLOSED || ws.readyState === ws.CLOSING) {
        ws.terminate()
        return false
      }
      return true
    },
    readRequest: (buffer: Buffer, binary: boolean) => {
      if (buffer.length === pingConst.length && buffer.toString() === pingConst) {
        return { method: pingConst, params: [], id: -1, time: Date.now() }
      }
      return rpcHandler.readRequest(buffer, binary)
    },
    data: () => data,
    sendPong: () => {
      if (ws.readyState !== ws.OPEN || cs.isClosed) {
        return
      }
      ws.send(pongConst)
    },
    send: async (ctx: MeasureContext, msg, binary, _compression): Promise<void> => {
      const smsg = rpcHandler.serialize(msg, binary)
      if (ws.readyState !== ws.OPEN || cs.isClosed) {
        return
      }

      // Messages are handed to the socket one at a time, in call order. Everybody waiting for
      // backpressure wakes up together, so without this they would all pass the check below
      // before the first of them has put its data into the socket.
      const previous = sendQueue
      let release: () => void = () => {}
      sendQueue = new Promise<void>((resolve) => {
        release = resolve
      })
      let sent: Promise<void>
      try {
        await previous

        // We need to be sure all data is send before we will send more.
        if (cs.isBackpressure()) {
          await cs.backpressure(ctx)
        }

        let sendMsg = smsg
        if (_compression) {
          sendMsg = await compress(smsg)
        }
        if (ws.readyState !== ws.OPEN || cs.isClosed) {
          return
        }
        const st = platformNow()
        sent = new Promise<void>((resolve) => {
          const handleErr = (err?: Error): void => {
            ctx.counter('server-msg-send-delta', platformNow() - st)
            if (err != null) {
              if (!`${err.message}`.includes('WebSocket is not open')) {
                ctx.error('send error', { err })
                Analytics.handleError(err)
              }
            }
            resolve() // In any case we need to resolve.
          }
          ws.send(sendMsg, { binary: true }, handleErr)
        })
      } finally {
        // The data is in the socket buffer now, the next message may check backpressure.
        release()
      }
      await sent
    }
  }
  return cs
}
function wrapRes (res: ExpressResponse): BlobResponse {
  return {
    aborted: false,
    cork: (cb) => {
      cb()
    },
    end: () => res.end(),
    pipeFrom: (readable) => readable.pipe(res),
    status: (code) => res.status(code),
    writeHead: (code, header) => res.writeHead(code, header)
  }
}
