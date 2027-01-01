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

import { AccountRole, type AccountUuid, type MeasureContext, type Ref, type WorkspaceUuid } from '@hcengineering/core'
import contact, { type Person } from '@hcengineering/contact'
import love, {
  getGuestIdentity,
  MeetingStatus,
  parseGuestIdentity,
  type MeetingGuest,
  type MeetingGuestInvite,
  type MeetingMinutes
} from '@hcengineering/love'
import { setMetadata } from '@hcengineering/platform'
import type { AuditEvent } from '@hcengineering/server-core'
import serverToken, { decodeToken, generateToken } from '@hcengineering/server-token'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import { createLoveService, type LoveService } from '../app'
import { getClient } from '../client'
import config from '../config'
import { WorkspaceClient } from '../workspaceClient'
import { FakeLiveKit } from './support/fake-livekit'
import { MemoryClient } from './support/memory-client'
import { MemoryQueue } from './support/memory-queue'

jest.mock('../client', () => ({ getClient: jest.fn() }))
jest.mock('../config', () => ({
  __esModule: true,
  default: {
    Secret: 'secret',
    ApiKey: 'devkey',
    ApiSecret: 'livekit-api-secret-for-tests-only',
    LiveKitHost: '',
    LiveKitProject: 'test',
    LiveKitWebhookKey: '',
    LiveKitWebhookSecret: '',
    Agents: [],
    CorsOrigins: [],
    TrustProxy: [],
    PollingIntervalMs: 60 * 60 * 1000,
    MaxGuests: 2,
    MaxWaitingGuests: 3,
    RecordingEnabled: false,
    TranscriptionEnabled: false
  }
}))

const workspace = '6f1e9b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b' as WorkspaceUuid
const host = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AccountUuid
const colleague = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as AccountUuid
const workspaceGuest = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f' as AccountUuid
const meetingId = '0123456789abcdef01234567' as Ref<MeetingMinutes>
const roomName = `${workspace}_${meetingId}`
const roles = new Map([
  [host, AccountRole.User],
  [colleague, AccountRole.User],
  [workspaceGuest, AccountRole.Guest]
])

interface Reply {
  status: number
  body: any
}

describe('calls with guests', () => {
  let livekit: FakeLiveKit
  let platform: MemoryClient
  let queue: MemoryQueue
  let service: LoveService
  let server: Server
  let url: string
  let audit: AuditEvent[]
  let ctx: MeasureContext

  beforeEach(async () => {
    setMetadata(serverToken.metadata.Secret, 'secret')
    livekit = new FakeLiveKit(config.ApiKey, config.ApiSecret)
    config.LiveKitHost = await livekit.start()

    platform = new MemoryClient()
    ;(getClient as jest.Mock).mockResolvedValue(platform)
    platform.put({
      _id: meetingId,
      _class: love.class.MeetingMinutes,
      status: MeetingStatus.Pending,
      title: 'Supplier audit',
      attachedTo: 'room'
    })
    for (const account of roles.keys()) {
      platform.put({ _id: personOf(account), _class: contact.class.Person, personUuid: account, name: 'Doe,John' })
    }

    audit = []
    queue = new MemoryQueue()
    const context: Partial<MeasureContext> = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      with: (async (_name: string, _params: unknown, action: (ctx: MeasureContext) => unknown) =>
        await action(ctx)) as MeasureContext['with'],
      newChild: () => ctx
    }
    ctx = context as MeasureContext
    service = createLoveService({
      ctx,
      queue,
      recordAudit: async (_ctx, event) => {
        audit.push(event)
      },
      getWorkspaceName: async () => 'Medica Devices GmbH',
      getLoginInfo: async (token) => {
        const { account, workspace } = decodeToken(token)
        return { account, workspace, role: roles.get(account), workspaceUrl: 'ws', endpoint: '', token }
      }
    })
    await new Promise<void>((resolve) => {
      server = service.app.listen(0, '127.0.0.1', resolve)
    })
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    livekit.webhookUrl = `${url}/webhook`
  })

  afterEach(async () => {
    livekit.webhookUrl = ''
    service.close()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await livekit.stop()
  })

  function personOf (account: AccountUuid): Ref<Person> {
    return `person-${account}` as Ref<Person>
  }

  async function post (path: string, body: Record<string, unknown>, account?: AccountUuid): Promise<Reply> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (account !== undefined) headers.Authorization = `Bearer ${generateToken(account, workspace)}`
    const response = await fetch(url + path, { method: 'POST', headers, body: JSON.stringify(body) })
    const text = await response.text()
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {}
    return { status: response.status, body: parsed }
  }

  async function asMember (path: string, body: Record<string, unknown> = {}, account = host): Promise<Reply> {
    return await post(path, { meetingId, ...body }, account)
  }

  async function enter (account: AccountUuid): Promise<void> {
    const { body } = await asMember('/getToken', {}, account)
    await livekit.join(body)
    await queue.settle()
  }

  async function invite (): Promise<{ token: string, inviteId: Ref<MeetingGuestInvite> }> {
    return (await asMember('/guestInvite/create')).body
  }

  async function ask (token: string, extra: Record<string, unknown> = {}): Promise<Reply> {
    return await post('/guest/request', { invite: token, name: 'Anna Weber', consentVersion: '1', ...extra })
  }

  async function wait (token: string): Promise<{ session: string, guestId: Ref<MeetingGuest> }> {
    const { status, body } = await ask(token)
    expect(status).toBe(200)
    return { session: body.session, guestId: body.session.split('.')[1] }
  }

  async function visit (token: string): Promise<{ session: string, guestId: Ref<MeetingGuest>, roomToken: string }> {
    const guest = await wait(token)
    expect((await asMember('/guest/admit', { guestId: guest.guestId })).status).toBe(200)
    const roomToken: string = (await post('/guest/status', { session: guest.session })).body.token
    await livekit.join(roomToken)
    await queue.settle()
    return { ...guest, roomToken }
  }

  function guestRecord (guestId: Ref<MeetingGuest>): MeetingGuest {
    return platform.docs.get(guestId) as MeetingGuest
  }

  function guestsInRoom (): string[] {
    return livekit.identities(roomName).filter((it) => parseGuestIdentity(it) !== undefined)
  }

  function auditedEvents (): string[] {
    return audit.map((it) => it.event)
  }

  it('lets a guest in only after a member in the meeting admits them', async () => {
    await enter(host)
    const { token } = await invite()
    expect((await post('/guest/open', { invite: token })).body).toMatchObject({
      organization: 'Medica Devices GmbH',
      meetingStatus: 'active'
    })

    const { session, guestId } = await wait(token)
    expect((await post('/guest/status', { session })).body).toEqual({ status: 'waiting' })

    const held = post('/guest/status', { session, wait: true })
    expect((await asMember('/guest/admit', { guestId })).body).toEqual({ admitted: [guestId] })
    const state = (await held).body
    expect(state).toEqual({ status: 'admitted', token: expect.any(String), wsUrl: config.LiveKitHost })

    await livekit.join(state.token)
    await queue.settle()
    expect(guestsInRoom()).toEqual([getGuestIdentity(guestId)])
    expect(guestRecord(guestId)).toMatchObject({ status: 'joined', name: 'Anna Weber', decidedBy: host })

    await livekit.leave(roomName, getGuestIdentity(guestId))
    await queue.settle()
    expect(guestRecord(guestId)).toMatchObject({ status: 'left', leftOn: expect.any(Number) })
    expect(auditedEvents()).toEqual([
      'meeting.guest.invite.create',
      'meeting.guest.request',
      'meeting.guest.admit',
      'meeting.guest.join',
      'meeting.guest.leave'
    ])
  })

  it('creates no Person and no ParticipantInfo for a guest', async () => {
    await enter(host)
    await visit((await invite()).token)
    expect(await platform.findAll(contact.class.Person, {})).toHaveLength(roles.size)
    const infos = await platform.findAll(love.class.ParticipantInfo, {})
    expect(infos.map((it) => it.person)).toEqual([personOf(host)])
  })

  it('gives a guest a microphone and a camera, and nothing else', async () => {
    await enter(host)
    const { guestId } = await visit((await invite()).token)
    const identity = getGuestIdentity(guestId)
    livekit.publish(roomName, identity, 'MICROPHONE')
    livekit.publish(roomName, identity, 'CAMERA')
    expect(() => {
      livekit.publish(roomName, identity, 'SCREEN_SHARE')
    }).toThrow('permission denied')
    expect(livekit.grant(roomName, identity)).toMatchObject({
      room: roomName,
      canPublishData: false,
      canUpdateOwnMetadata: false
    })
    expect(livekit.grant(roomName, identity).roomAdmin).toBeUndefined()
  })

  it('accepts a decision only from a member who is in the meeting', async () => {
    await enter(host)
    const { session, guestId } = await wait((await invite()).token)
    expect(await asMember('/guest/admit', { guestId }, colleague)).toMatchObject({
      status: 403,
      body: { error: 'not-in-meeting' }
    })

    await enter(workspaceGuest)
    expect((await asMember('/guest/admit', { guestId }, workspaceGuest)).status).toBe(403)
    expect((await post('/guest/admit', { meetingId, guestId })).status).toBe(401)
    expect((await post('/guest/status', { session })).body).toEqual({ status: 'waiting' })

    await enter(colleague)
    expect((await asMember('/guest/admit', { guestId }, colleague)).status).toBe(200)
  })

  it('does not let a guest decide for another guest', async () => {
    await enter(host)
    const { token } = await invite()
    const inside = await visit(token)
    const { guestId } = await wait(token)
    for (const credential of [inside.session, inside.roomToken]) {
      const response = await fetch(`${url}/guest/admit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
        body: JSON.stringify({ meetingId, guestId })
      })
      expect(response.status).toBe(401)
    }
  })

  it('refuses a denied guest at once and lets them ask again later', async () => {
    await enter(host)
    const { token } = await invite()
    const { session, guestId } = await wait(token)
    expect((await asMember('/guest/deny', { guestId })).status).toBe(200)
    expect((await post('/guest/status', { session })).body).toEqual({ status: 'denied' })
    expect(await ask(token, { session })).toMatchObject({ status: 429, body: { error: 'try-later' } })

    await platform.update(guestRecord(guestId), { decidedOn: Date.now() - 2 * 60 * 1000 })
    expect((await ask(token, { session })).status).toBe(200)
  })

  it('removes a guest for good', async () => {
    await enter(host)
    const { token } = await invite()
    const { session, guestId, roomToken } = await visit(token)
    expect((await asMember('/guest/remove', { guestId })).status).toBe(200)
    await queue.settle()
    expect(guestsInRoom()).toEqual([])
    expect(guestRecord(guestId).status).toBe('removed')

    expect((await post('/guest/status', { session })).body).toEqual({ status: 'removed' })
    expect(await ask(token, { session })).toMatchObject({ status: 403, body: { error: 'removed' } })
    await expect(livekit.join(roomToken)).rejects.toThrow()
  })

  it('puts out a guest who enters without a current admission', async () => {
    await enter(host)
    const { token } = await invite()
    const { guestId, session } = await wait(token)
    await asMember('/guest/admit', { guestId })
    const roomToken: string = (await post('/guest/status', { session })).body.token
    await platform.update(guestRecord(guestId), { status: 'expired' })

    await livekit.join(roomToken)
    await queue.settle()
    expect(guestsInRoom()).toEqual([])
    expect(auditedEvents()).not.toContain('meeting.guest.join')
  })

  it('lets a guest return after a lost connection without another admission', async () => {
    await enter(host)
    const { session, guestId } = await visit((await invite()).token)
    await livekit.leave(roomName, getGuestIdentity(guestId))
    await queue.settle()
    await livekit.join((await post('/guest/status', { session })).body.token)
    await queue.settle()
    expect(guestRecord(guestId).status).toBe('joined')
  })

  it('turns off the microphone of a guest and leaves the camera', async () => {
    await enter(host)
    const { guestId } = await visit((await invite()).token)
    const identity = getGuestIdentity(guestId)
    livekit.publish(roomName, identity, 'MICROPHONE')
    livekit.publish(roomName, identity, 'CAMERA')
    expect((await asMember('/guest/mute', { guestId, track: 'microphone' })).status).toBe(200)
    expect(livekit.tracks(roomName, identity).map((it) => [it.source, it.muted])).toEqual([
      ['MICROPHONE', true],
      ['CAMERA', false]
    ])
  })

  it('cannot be used to turn off a member', async () => {
    await enter(host)
    await enter(colleague)
    livekit.publish(roomName, personOf(colleague), 'MICROPHONE')
    const result = await asMember('/guest/mute', { guestId: personOf(colleague), track: 'microphone' })
    expect(result.status).toBe(404)
    expect((await asMember('/guest/remove', { guestId: personOf(colleague) })).status).toBe(404)
    expect(livekit.tracks(roomName, personOf(colleague))[0].muted).toBe(false)
  })

  it('refuses everybody who waits by a revoked invite and keeps those who are inside', async () => {
    await enter(host)
    const { token, inviteId } = await invite()
    const inside = await visit(token)
    const outside = await wait(token)
    expect((await asMember('/guestInvite/revoke', { inviteId })).status).toBe(200)
    expect((await post('/guest/status', { session: outside.session })).body).toEqual({ status: 'denied' })
    expect((await ask(token)).status).toBe(404)
    expect((await post('/guest/open', { invite: token })).status).toBe(404)
    expect(guestsInRoom()).toEqual([getGuestIdentity(inside.guestId)])
  })

  it('limits those who wait and those who are inside', async () => {
    await enter(host)
    const { token } = await invite()
    await wait(token)
    await wait(token)
    const last = await wait(token)
    expect(await ask(token)).toMatchObject({ status: 409, body: { error: 'lobby-full' } })

    expect((await asMember('/guest/admit', { all: true })).body.admitted).toHaveLength(2)
    expect(await asMember('/guest/admit', { guestId: last.guestId })).toMatchObject({
      status: 409,
      body: { error: 'meeting-full' }
    })
  })

  it('does not count a cancelled request', async () => {
    await enter(host)
    const { token } = await invite()
    const { session, guestId } = await wait(token)
    expect((await post('/guest/cancel', { session })).status).toBe(200)
    expect(guestRecord(guestId).status).toBe('cancelled')
    expect(await asMember('/guest/admit', { guestId })).toMatchObject({
      status: 409,
      body: { error: 'already-decided' }
    })
  })

  it('does not accept a request before the start, a bad name or a missing consent', async () => {
    const { token } = await invite()
    expect(await ask(token)).toMatchObject({ status: 409, body: { error: 'not-started' } })
    await enter(host)
    expect((await ask(token, { name: ' ' })).body).toEqual({ error: 'invalid-name' })
    expect((await ask(token, { name: '<b>Host</b>' })).body).toEqual({ error: 'invalid-name' })
    expect((await ask(token, { consentVersion: undefined })).body).toEqual({ error: 'consent-required' })
  })

  it('does not accept a session with another secret', async () => {
    await enter(host)
    const { token } = await invite()
    const first = await wait(token)
    const second = await wait(token)
    const forged = [workspace, first.guestId, second.session.split('.')[2]].join('.')
    expect((await post('/guest/status', { session: forged })).status).toBe(401)
    expect((await post('/guest/cancel', { session: forged })).status).toBe(401)
    expect(guestRecord(first.guestId).status).toBe('waiting')
  })

  it('keeps a scheduled meeting and its invites until it starts', async () => {
    await platform.update(platform.docs.get(meetingId) as MeetingMinutes, { status: MeetingStatus.Scheduled })
    const { token } = await invite()
    const wsClient = await WorkspaceClient.create(workspace, ctx)
    expect(await wsClient.checkUnfinishedMeetings([])).toBe(true)
    expect((await post('/guest/open', { invite: token })).body).toMatchObject({ meetingStatus: 'scheduled' })
  })

  it('finishes a scheduled meeting that nobody started a day after its time', async () => {
    const hour = 60 * 60 * 1000
    const wsClient = await WorkspaceClient.create(workspace, ctx)
    const check = async (meetingScheduledDate: number): Promise<MeetingStatus> => {
      await platform.update(platform.docs.get(meetingId) as MeetingMinutes, {
        status: MeetingStatus.Scheduled,
        meetingScheduledDate
      })
      await wsClient.checkUnfinishedMeetings([])
      return (platform.docs.get(meetingId) as MeetingMinutes).status
    }
    expect(await check(Date.now() + hour)).toBe(MeetingStatus.Scheduled)
    expect(await check(Date.now() - 23 * hour)).toBe(MeetingStatus.Scheduled)
    expect(await check(Date.now() - 24 * hour)).toBe(MeetingStatus.Finished)
  })

  it('tells a guest to wait while the meeting has not become active', async () => {
    const { token } = await invite()
    expect((await post('/guest/open', { invite: token })).body).toMatchObject({ meetingStatus: 'scheduled' })
  })

  it('limits the requests made by one invite, also when they are cancelled', async () => {
    await enter(host)
    const { token } = await invite()
    for (let i = 0; i < 20; i++) {
      await post('/guest/cancel', { session: (await wait(token)).session })
    }
    expect((await ask(token)).status).toBe(429)
  })

  it('ends the access of guests when the meeting finishes', async () => {
    await enter(host)
    const { token } = await invite()
    const inside = await visit(token)
    const outside = await wait(token)
    await livekit.leave(roomName, getGuestIdentity(inside.guestId))
    await livekit.leave(roomName, personOf(host))
    await queue.settle()

    expect((platform.docs.get(meetingId) as MeetingMinutes).status).toBe(MeetingStatus.Finished)
    expect((await post('/guest/open', { invite: token })).status).toBe(404)
    expect((await post('/guest/status', { session: outside.session })).body).toEqual({ status: 'expired' })
    const returned = (await post('/guest/status', { session: inside.session })).body
    expect(returned.token).toBeUndefined()
  })

  it('keeps the link of a meeting that is held again, but not the admissions', async () => {
    await enter(host)
    const { token } = await invite()
    const before = await visit(token)
    await livekit.leave(roomName, getGuestIdentity(before.guestId))
    await livekit.leave(roomName, personOf(host))
    await queue.settle()
    await platform.update(platform.docs.get(meetingId) as MeetingMinutes, { status: MeetingStatus.Scheduled })

    await enter(host)
    expect((await post('/guest/open', { invite: token })).body).toMatchObject({ meetingStatus: 'active' })
    expect((await post('/guest/status', { session: before.session })).body).toEqual({ status: 'expired' })
    await livekit.join(before.roomToken)
    await queue.settle()
    expect(guestsInRoom()).toEqual([])

    const again = await visit(token)
    expect(guestsInRoom()).toEqual([getGuestIdentity(again.guestId)])
  })
})
