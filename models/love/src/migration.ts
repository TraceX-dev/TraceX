//
// Copyright © 2024 Hardcore Engineering Inc.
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

import contact from '@hcengineering/contact'
import { buildSocialIdString, SocialIdType, TxOperations, type Ref, type Space } from '@hcengineering/core'
import drive from '@hcengineering/drive'
import {
  MeetingStatus,
  RoomAccess,
  RoomType,
  createDefaultRooms,
  createPersonalOffice,
  isOffice,
  loveId,
  type Floor
} from '@hcengineering/love'
import {
  createDefaultSpace,
  migrateSpace,
  tryMigrate,
  tryUpgrade,
  type MigrateOperation,
  type MigrationClient,
  type MigrationUpgradeClient
} from '@hcengineering/model'
import core from '@hcengineering/model-core'
import { DOMAIN_LOVE, DOMAIN_MEETING_MINUTES } from '.'
import love from './plugin'

async function createDefaultFloor (tx: TxOperations): Promise<void> {
  const current = await tx.findOne(love.class.Floor, {
    _id: love.ids.MainFloor
  })
  if (current === undefined) {
    await tx.createDoc(
      love.class.Floor,
      core.space.Workspace,
      {
        name: 'Main'
      },
      love.ids.MainFloor
    )
  }
}

async function createRooms (client: MigrationUpgradeClient): Promise<void> {
  const tx = new TxOperations(client, core.account.System)
  const rooms = await client.findAll(love.class.Room, {})
  for (const room of rooms) {
    await tx.remove(room)
  }
  const employees = await client.findAll(contact.mixin.Employee, { active: true })

  const data = createDefaultRooms(
    employees.map((p) => p._id),
    true,
    false
  )
  for (const room of data) {
    const _class = isOffice(room) ? love.class.Office : love.class.Room
    await tx.createDoc(_class, core.space.Workspace, room, room._id)
  }
}

async function createReception (client: MigrationUpgradeClient): Promise<void> {
  const tx = new TxOperations(client, core.account.System)
  const current = await tx.findOne(love.class.Room, {
    _id: love.ids.Reception
  })
  if (current !== undefined) return
  await tx.createDoc(
    love.class.Room,
    core.space.Workspace,
    {
      name: 'Reception',
      type: RoomType.Reception,
      access: RoomAccess.Open,
      floor: '' as Ref<Floor>,
      width: 100,
      height: 0,
      x: 0,
      y: 0,
      language: 'en',
      startWithTranscription: false,
      startWithRecording: false,
      description: null
    },
    love.ids.Reception
  )
}

// Keep in sync with aiBotAccountEmail from @hcengineering/ai-bot
const aiBotSocialKey = buildSocialIdString({ type: SocialIdType.EMAIL, value: 'huly.ai.bot@hc.engineering' })

/**
 * Offices used to be drawn on the floor plan by a maintainer. Without the plan every active employee
 * needs one: a free office is assigned first, a new one is created when there is none left.
 */
async function createMissingOffices (client: MigrationUpgradeClient): Promise<void> {
  const tx = new TxOperations(client, core.account.System)
  const employees = await client.findAll(contact.mixin.Employee, { active: true })
  const offices = await client.findAll(love.class.Office, {})
  const botIdentities = await client.findAll(contact.class.SocialIdentity, { key: aiBotSocialKey })
  const bots = new Set(botIdentities.map((it) => it.attachedTo))
  const withOffice = new Set(offices.map((it) => it.person))
  const free = offices.filter((it) => it.person === null)

  for (const employee of employees) {
    if (employee.role === 'GUEST' || bots.has(employee._id) || withOffice.has(employee._id)) continue
    const office = free.shift()
    if (office !== undefined) {
      await tx.update(office, { person: employee._id })
    } else {
      await tx.createDoc(love.class.Office, core.space.Workspace, createPersonalOffice(employee._id))
    }
  }
}

export const loveOperation: MigrateOperation = {
  async migrate (client: MigrationClient, mode): Promise<void> {
    await tryMigrate(mode, client, loveId, [
      {
        state: 'removeDeprecatedSpace',
        mode: 'upgrade',
        func: async (client: MigrationClient) => {
          await migrateSpace(client, 'love:space:Rooms' as Ref<Space>, core.space.Workspace, [DOMAIN_LOVE])
        }
      },
      {
        state: 'setup-defaults-settings-v2',
        mode: 'upgrade',
        func: async (client: MigrationClient) => {
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Room, language: { $exists: false } },
            { language: 'en' }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Office, language: { $exists: false } },
            { language: 'en' }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Room, type: RoomType.Video, startWithTranscription: { $exists: false } },
            { startWithTranscription: true }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Room, startWithTranscription: { $exists: false } },
            { startWithTranscription: false }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Office, startWithTranscription: { $exists: false } },
            { startWithTranscription: false }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Room, type: RoomType.Video, startWithRecording: { $exists: false } },
            { startWithRecording: true }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Room, startWithRecording: { $exists: false } },
            { startWithRecording: false }
          )
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Office, startWithRecording: { $exists: false } },
            { startWithRecording: false }
          )
        }
      },
      {
        state: 'move-meeting-minutes',
        mode: 'upgrade',
        func: async (client) => {
          await client.move(DOMAIN_LOVE, { _class: love.class.MeetingMinutes }, DOMAIN_MEETING_MINUTES)
        }
      },
      {
        state: 'default-meeting-minutes-status',
        mode: 'upgrade',
        func: async (client) => {
          await client.update(
            DOMAIN_MEETING_MINUTES,
            { status: { $exists: false } },
            { status: MeetingStatus.Finished }
          )
        }
      },
      {
        state: 'meeting-minutes-reindex-v1',
        func: async (client) => {
          await client.reindex(DOMAIN_MEETING_MINUTES, [love.class.MeetingMinutes])
        }
      },
      {
        state: 'office-rooms-to-video-v1',
        mode: 'upgrade',
        func: async (client: MigrationClient) => {
          await client.update(
            DOMAIN_LOVE,
            { _class: love.class.Office, type: RoomType.Audio },
            { type: RoomType.Video }
          )
        }
      }
    ])
  },
  async upgrade (state: Map<string, Set<string>>, client: () => Promise<MigrationUpgradeClient>, mode): Promise<void> {
    await tryUpgrade(mode, state, client, loveId, [
      {
        state: 'initial-defaults',
        func: async (client) => {
          const tx = new TxOperations(client, core.account.System)
          await createDefaultFloor(tx)
        }
      },
      {
        state: 'createRooms_v2',
        func: createRooms
      },

      {
        state: 'create-reception',
        func: async (client) => {
          await createReception(client)
        }
      },
      {
        state: 'create-missing-offices-v1',
        func: createMissingOffices
      },
      {
        state: 'create-drive',
        func: async (client) => {
          await createDefaultSpace(
            client,
            love.space.Drive,
            {
              name: 'Records',
              description: 'Office records',
              type: drive.spaceType.DefaultDrive,
              autoJoin: true
            },
            drive.class.Drive
          )
        }
      }
    ])
  }
}
