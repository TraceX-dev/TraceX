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

import { createRestClient, getWorkspaceToken, loadServerConfig, type RestClient } from '@hcengineering/api-client'
import core, {
  generateId,
  MeasureMetricsContext,
  systemAccountUuid,
  type AccountUuid,
  type AttachedData,
  type Ref
} from '@hcengineering/core'
import love, {
  MeetingStatus,
  RecordingState,
  RoomAccess,
  TranscriptionState,
  type MeetingGuest,
  type MeetingGuestInvite,
  type MeetingMinutes
} from '@hcengineering/love'
import { setMetadata } from '@hcengineering/platform'
import serverClient from '@hcengineering/server-client'
import serverToken, { generateToken } from '@hcengineering/server-token'
import { WorkspaceClient } from '../workspaceClient'

// Runs against the environment of ws-tests, where the workspace and its user are prepared.
const serverUrl = process.env.LOVE_TEST_SERVER_URL
const platformTest = serverUrl === undefined ? describe.skip : describe

platformTest('guest records on a running platform', () => {
  const now = Date.now()
  const hour = 60 * 60 * 1000
  let member: RestClient
  let account: AccountUuid
  let service: WorkspaceClient
  let meeting: MeetingMinutes

  beforeAll(async () => {
    const url = serverUrl ?? ''
    const config = await loadServerConfig(url)
    setMetadata(serverClient.metadata.Endpoint, config.ACCOUNTS_URL)
    setMetadata(serverToken.metadata.Secret, 'secret')
    setMetadata(serverToken.metadata.Service, 'love')

    const ws = await getWorkspaceToken(url, { email: 'user1', password: '1234', workspace: 'api-tests' }, config)
    member = createRestClient(ws.endpoint, ws.workspaceId, ws.token)
    account = ws.info.account
    service = await WorkspaceClient.create(ws.workspaceId, new MeasureMetricsContext('love-platform-test', {}))

    const system = createRestClient(
      ws.endpoint,
      ws.workspaceId,
      generateToken(systemAccountUuid, ws.workspaceId, { service: 'love' })
    )
    const data: AttachedData<MeetingMinutes> = {
      title: 'Guest records',
      description: null,
      status: MeetingStatus.Active,
      transcriptionState: TranscriptionState.NotStarted,
      recordingState: RecordingState.NotStarted,
      access: RoomAccess.Open,
      language: 'en',
      startWithRecording: false,
      startWithTranscription: false,
      direct: false
    }
    const id = await system.addCollection(
      love.class.MeetingMinutes,
      core.space.Workspace,
      love.ids.Reception,
      love.class.Room,
      'meetings',
      data
    )
    meeting = (await service.findMeetingById(id)) as MeetingMinutes
  }, 60000)

  afterAll(async () => {
    await WorkspaceClient.closeAll()
  })

  async function createInvite (expiresOn = now + hour): Promise<MeetingGuestInvite> {
    const id = await service.createGuestInvite(meeting, {
      kind: 'shared',
      secretHash: generateId(),
      expiresOn,
      issuedBy: account
    })
    return (await service.findGuestInvite(id)) as MeetingGuestInvite
  }

  async function createGuest (invite: Ref<MeetingGuestInvite>): Promise<MeetingGuest> {
    const id = await service.createMeetingGuest(meeting, {
      name: 'Anna Weber',
      invite,
      status: 'waiting',
      sessionHash: generateId(),
      requestedOn: now,
      consentOn: now,
      consentVersion: '1'
    })
    return (await service.findMeetingGuest(id)) as MeetingGuest
  }

  it('counts only invites that are neither revoked nor expired', async () => {
    const before = await service.countActiveGuestInvites(meeting._id, now)
    const active = await createInvite()
    await createInvite(now - 1)
    expect(await service.countActiveGuestInvites(meeting._id, now)).toBe(before + 1)
    await service.revokeGuestInvite(active, account, now)
    expect(await service.countActiveGuestInvites(meeting._id, now)).toBe(before)
    expect((await service.findGuestInvite(active._id))?.revokedBy).toBe(account)
  }, 60000)

  it('finds guests of a meeting by status', async () => {
    const guest = await createGuest((await createInvite())._id)
    expect((await service.findMeetingGuests(meeting._id, ['waiting'])).map((it) => it._id)).toContain(guest._id)
    await service.updateMeetingGuest(guest, { status: 'admitted' })
    expect((await service.findMeetingGuests(meeting._id, ['waiting'])).map((it) => it._id)).not.toContain(guest._id)
  }, 60000)

  it('lets a member read the records of guests but not write them', async () => {
    const invite = await createInvite()
    await service.revokeGuestInvite(invite, account, now)
    const guest = await createGuest(invite._id)

    const visible = await member.findOne(love.class.MeetingGuest, { _id: guest._id })
    expect(visible?.name).toBe('Anna Weber')
    await expect(member.update(guest, { status: 'admitted' })).rejects.toThrow()
    await expect(member.update(invite, { expiresOn: now + 2 * hour })).rejects.toThrow()
    await expect(member.remove(guest)).rejects.toThrow()
    expect((await service.findMeetingGuest(guest._id))?.status).toBe('waiting')
  }, 60000)

  it('ends the access of guests when the meeting finishes', async () => {
    const invite = await createInvite()
    const guest = await createGuest(invite._id)
    await service.finishMeeting(meeting._id, now)
    expect((await service.findGuestInvite(invite._id))?.revokedOn).toBeUndefined()
    expect(await service.findMeetingGuest(guest._id)).toMatchObject({ status: 'expired', closedOn: now })
  }, 60000)
})
