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

import { createHash } from 'crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { AccessToken, TokenVerifier, type ClaimGrants, type VideoGrant } from 'livekit-server-sdk'
import type { AddressInfo } from 'net'

export type FakeTrackSource = 'MICROPHONE' | 'CAMERA' | 'SCREEN_SHARE'

interface FakeTrack {
  sid: string
  source: FakeTrackSource
  muted: boolean
}

interface FakeParticipant {
  sid: string
  identity: string
  name: string
  metadata: string
  kind: 'STANDARD' | 'AGENT'
  tracks: FakeTrack[]
  grant: VideoGrant
}

interface FakeRoom {
  sid: string
  name: string
  metadata: string
  participants: Map<string, FakeParticipant>
}

const GRANT_SOURCES: Record<FakeTrackSource, string> = {
  MICROPHONE: 'microphone',
  CAMERA: 'camera',
  SCREEN_SHARE: 'screen_share'
}

/**
 * The part of a LiveKit server that the love service talks to: the room API over HTTP and signed webhooks,
 * with rooms and participants kept in memory. Tokens are verified the way the server does it, so a wrong
 * grant fails here too. There is no media: a test enters a room and publishes by calling methods.
 */
export class FakeLiveKit {
  webhookUrl = ''
  private readonly rooms = new Map<string, FakeRoom>()
  private readonly revoked = new Map<string, bigint>()
  private readonly verifier: TokenVerifier
  private server: Server | undefined
  private ids = 0

  constructor (
    private readonly apiKey: string,
    private readonly apiSecret: string
  ) {
    this.verifier = new TokenVerifier(apiKey, apiSecret)
  }

  async start (port = 0): Promise<string> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        reply(res, 500, { code: 'internal', msg: String(err) })
      })
    })
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
    this.server = server
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  async stop (): Promise<void> {
    this.server?.closeAllConnections()
    await new Promise<void>((resolve) => {
      if (this.server === undefined) resolve()
      else {
        this.server.close(() => {
          resolve()
        })
      }
    })
  }

  /** Connect to a room with a token as a client does; throws when the server would refuse. */
  async join (token: string): Promise<string> {
    const claims = await this.verifier.verify(token)
    const grant = claims.video
    const identity = (claims as ClaimGrants & { sub?: string }).sub ?? ''
    if (grant?.roomJoin !== true || grant.room === undefined || identity === '') throw new Error('permission denied')
    const issued = BigInt((claims as ClaimGrants & { nbf?: number }).nbf ?? 0)
    if (issued < (this.revoked.get(`${grant.room}/${identity}`) ?? 0n)) throw new Error('token revoked')

    const room = this.rooms.get(grant.room) ?? (await this.openRoom(grant.room, ''))
    const participant: FakeParticipant = {
      sid: this.nextId('PA'),
      identity,
      name: claims.name ?? '',
      metadata: claims.metadata ?? '',
      kind: 'STANDARD',
      tracks: [],
      grant
    }
    room.participants.set(identity, participant)
    await this.emit('participant_joined', room, participant)
    return identity
  }

  publish (roomName: string, identity: string, source: FakeTrackSource): void {
    const participant = this.requireParticipant(roomName, identity)
    const sources = participant.grant.canPublishSources as unknown as string[] | undefined
    if (participant.grant.canPublish === false || (sources !== undefined && !sources.includes(GRANT_SOURCES[source]))) {
      throw new Error('permission denied')
    }
    participant.tracks.push({ sid: this.nextId('TR'), source, muted: false })
  }

  async leave (roomName: string, identity: string): Promise<void> {
    const room = this.rooms.get(roomName)
    const participant = room?.participants.get(identity)
    if (room === undefined || participant === undefined) return
    room.participants.delete(identity)
    await this.emit('participant_left', room, participant)
    if (room.participants.size === 0) {
      this.rooms.delete(roomName)
      await this.emit('room_finished', room)
    }
  }

  identities (roomName: string): string[] {
    return Array.from(this.rooms.get(roomName)?.participants.keys() ?? [])
  }

  tracks (roomName: string, identity: string): FakeTrack[] {
    return this.requireParticipant(roomName, identity).tracks
  }

  grant (roomName: string, identity: string): VideoGrant {
    return this.requireParticipant(roomName, identity).grant
  }

  private requireParticipant (roomName: string, identity: string): FakeParticipant {
    const participant = this.rooms.get(roomName)?.participants.get(identity)
    if (participant === undefined) throw new Error(`No participant ${identity} in ${roomName}`)
    return participant
  }

  private nextId (prefix: string): string {
    return `${prefix}_${++this.ids}`
  }

  private async openRoom (name: string, metadata: string): Promise<FakeRoom> {
    const room: FakeRoom = { sid: this.nextId('RM'), name, metadata, participants: new Map() }
    this.rooms.set(name, room)
    await this.emit('room_started', room)
    return room
  }

  private async emit (event: string, room: FakeRoom, participant?: FakeParticipant): Promise<void> {
    if (this.webhookUrl === '') return
    const body = JSON.stringify({
      id: this.nextId('EV'),
      event,
      createdAt: String(Math.floor(Date.now() / 1000)),
      room: describeRoom(room),
      participant: participant !== undefined ? describeParticipant(participant) : undefined
    })
    const token = new AccessToken(this.apiKey, this.apiSecret)
    token.sha256 = createHash('sha256').update(body).digest('base64')
    await fetch(this.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/webhook+json', Authorization: await token.toJwt() },
      body
    })
  }

  private async handle (req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = /^\/twirp\/livekit\.RoomService\/(\w+)$/.exec(req.url ?? '')?.[1]
    let claims: ClaimGrants
    try {
      claims = await this.verifier.verify((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    } catch {
      reply(res, 401, { code: 'unauthenticated', msg: 'invalid token' })
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const grant = claims.video ?? {}

    const allowed =
      method === 'ListRooms'
        ? grant.roomList === true
        : method === 'CreateRoom'
          ? grant.roomCreate === true
          : grant.roomAdmin === true && grant.room === body.room
    if (!allowed) {
      reply(res, 403, { code: 'permission_denied', msg: 'permission denied' })
      return
    }

    switch (method) {
      case 'ListRooms': {
        const names: string[] = body.names ?? []
        const rooms = Array.from(this.rooms.values()).filter((it) => names.length === 0 || names.includes(it.name))
        reply(res, 200, { rooms: rooms.map(describeRoom) })
        return
      }
      case 'CreateRoom':
        reply(
          res,
          200,
          describeRoom(this.rooms.get(body.name) ?? (await this.openRoom(body.name, body.metadata ?? '')))
        )
        return
      case 'ListParticipants': {
        const participants = Array.from(this.rooms.get(body.room)?.participants.values() ?? [])
        reply(res, 200, { participants: participants.map(describeParticipant) })
        return
      }
      case 'RemoveParticipant':
        if (body.revokeTokenTs !== undefined) {
          this.revoked.set(`${body.room}/${body.identity}`, BigInt(body.revokeTokenTs))
        }
        if (this.rooms.get(body.room)?.participants.has(body.identity) !== true) {
          reply(res, 404, { code: 'not_found', msg: 'participant does not exist' })
          return
        }
        reply(res, 200, {})
        this.leave(body.room, body.identity).catch(() => {})
        return
      case 'MutePublishedTrack': {
        const track = this.rooms
          .get(body.room)
          ?.participants.get(body.identity)
          ?.tracks.find((it) => it.sid === body.trackSid)
        if (track === undefined) {
          reply(res, 404, { code: 'not_found', msg: 'track does not exist' })
          return
        }
        track.muted = body.muted === true
        reply(res, 200, { track })
        return
      }
      default:
        reply(res, 404, { code: 'bad_route', msg: `not supported by the fake: ${method}` })
    }
  }
}

function describeRoom (room: FakeRoom): Record<string, unknown> {
  return { sid: room.sid, name: room.name, metadata: room.metadata, numParticipants: room.participants.size }
}

function describeParticipant (participant: FakeParticipant): Record<string, unknown> {
  const { grant, ...info } = participant
  return { ...info, state: 'ACTIVE' }
}

function reply (res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
}
