/**

Copyright © 2026 TraceX SAS.

Licensed under the PolyForm Shield License 1.0.0 (the "License");
you may not use this file except in compliance with the License. You may
obtain a copy of the License at https://polyformproject.org/licenses/shield/1.0.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

See the License for the specific language governing permissions and
limitations under the License.
*/

import core, {
  AccountRole,
  type AttachedDoc,
  type Class,
  type Data,
  type InviteAccess,
  type Ref,
  type Space,
  type UserGroup
} from '@hcengineering/core'
import { expect, test, type PlaywrightWorkerArgs } from '@playwright/test'
import { ApiEndpoint } from '../API/Api'
import { type WorkspaceRestClient } from '../API/WorkspaceRestClient'
import { type SignUpData } from '../model/common-types'
import { LeftSideMenuPage } from '../model/left-side-menu-page'
import { SignInJoinPage } from '../model/signin-page'
import { generateId, generateUser, PlatformURI, PlatformUser, PlatformWs } from '../utils'
import {
  connectOwnerRest,
  FORBIDDEN,
  connectRest,
  createWorkspaceMember,
  loginAs,
  markup,
  openAsOwner,
  OWNER_PASSWORD,
  withRequest
} from '../guest/guest-utils'

// Class ids are spelled out: the sanity tests do not depend on the chunter plugin.
const CHANNEL = 'chunter:class:Channel' as Ref<Class<Space>>
const CHAT_MESSAGE = 'chunter:class:ChatMessage' as Ref<Class<MessageDoc>>

interface MessageDoc extends AttachedDoc {
  message: string
}

// Group membership is applied when the new member's employee is activated (first workbench connect),
// and space members follow the group in a trigger: give the access time to settle.
const ACCESS_TIMEOUT = 30_000

/**
 * User groups in invites: a member joining by an invite with groups is added to them on the first sign-in and
 * gets the spaces bound to the groups.
 */
test.describe('Invite with user groups', () => {
  test.describe.configure({ mode: 'serial' })

  interface Fixture {
    group: Ref<UserGroup>
    /** Invite access with the group, for invites created through the API. */
    access: Ref<InviteAccess>
    groupName: string
    channel: Ref<Space>
    message: string
  }

  let fixture: Fixture

  /** A user group and a private channel of the owner bound to it, with one message. */
  async function createGroupWithChannel (owner: WorkspaceRestClient): Promise<Fixture> {
    const groupName = `invite-group-${generateId(6)}`
    const createGroup = owner.factory.createTxCreateDoc(core.class.UserGroup, core.space.UserGroups, {
      name: groupName,
      members: []
    })
    expect(await owner.tx(createGroup), `create group ${groupName}`).toMatchObject({ ok: true })

    const channelName = `invite-groups-${generateId(6)}`
    const createChannel = owner.factory.createTxCreateDoc(CHANNEL, core.space.Space, {
      name: channelName,
      description: '',
      topic: '',
      private: true,
      archived: false,
      members: [owner.account.uuid],
      owners: [owner.account.uuid]
    } as unknown as Data<Space>)
    expect(await owner.tx(createChannel), `create channel ${channelName}`).toMatchObject({ ok: true })

    const bind = owner.factory.createTxUpdateDoc(CHANNEL, core.space.Space, createChannel.objectId, {
      groups: [createGroup.objectId]
    })
    expect(await owner.tx(bind), `bind ${groupName} to ${channelName}`).toMatchObject({ ok: true })

    const message = `Invite groups probe ${generateId(8)}`
    const post = owner.factory.createTxCollectionCUD(
      CHANNEL,
      createChannel.objectId,
      createChannel.objectId,
      'messages',
      owner.factory.createTxCreateDoc(CHAT_MESSAGE, createChannel.objectId, {
        message: markup(message),
        attachments: 0
      } as unknown as Data<MessageDoc>)
    )
    expect(await owner.tx(post), `post to ${channelName}`).toMatchObject({ ok: true })

    // What the invite dialog creates when groups are chosen; the invite refers to it
    const createAccess = owner.factory.createTxCreateDoc(core.class.InviteAccess, core.space.UserGroups, {
      groups: [createGroup.objectId]
    })
    expect(await owner.tx(createAccess), `create invite access for ${groupName}`).toMatchObject({ ok: true })

    return {
      group: createGroup.objectId,
      access: createAccess.objectId,
      groupName,
      channel: createChannel.objectId,
      message
    }
  }

  async function groupMembers (owner: WorkspaceRestClient, group: Ref<UserGroup>): Promise<string[]> {
    return (await owner.findOne(core.class.UserGroup, { _id: group }))?.members ?? []
  }

  /** Whether the client reads the channel and the message in it; both must agree. */
  async function readsChannel (client: WorkspaceRestClient, channel: Ref<Space>): Promise<boolean> {
    const seesSpace = (await client.findAll(CHANNEL, { _id: channel })).length > 0
    const seesMessages = (await client.findAll(CHAT_MESSAGE, { space: channel })).length > 0
    expect({ seesSpace, seesMessages }, `space and messages access of ${client.account.uuid}`).toEqual({
      seesSpace,
      seesMessages: seesSpace
    })
    return seesSpace
  }

  /** Waits until the user is (or is not) in the group and reads (or does not read) the bound channel. */
  async function expectGroupAccess (
    playwright: PlaywrightWorkerArgs['playwright'],
    user: SignUpData,
    expected: boolean
  ): Promise<void> {
    await withRequest(playwright, async (request) => {
      const owner = await connectOwnerRest(request)
      const client = await connectRest(request, user)
      await expect
        .poll(async () => (await groupMembers(owner, fixture.group)).includes(client.account.uuid), {
          timeout: ACCESS_TIMEOUT,
          message: `${user.email} in ${fixture.groupName}`
        })
        .toBe(expected)
      await expect
        .poll(async () => await readsChannel(client, fixture.channel), { timeout: ACCESS_TIMEOUT })
        .toBe(expected)
    })
  }

  test.beforeAll(async ({ playwright }) => {
    fixture = await withRequest(
      playwright,
      async (request) => await createGroupWithChannel(await connectOwnerRest(request))
    )
  })

  test('A member joining by an invite link with a group gets the group spaces', async ({ browser, playwright }) => {
    test.setTimeout(180_000)
    const user = generateUser()

    // The owner picks the group in the invite dialog
    const owner = await openAsOwner(browser)
    let link: string
    try {
      const menu = new LeftSideMenuPage(owner.page)
      await menu.appHeader().waitFor({ state: 'visible' })
      await menu.openProfileMenu()
      await menu.inviteToWorkspace()

      await owner.page.locator('button[data-id="invite-link-groups"]').click()
      await owner.page.locator('.selectPopup button.menu-item', { hasText: fixture.groupName }).click()
      await owner.page.keyboard.press('Escape')
      await expect(owner.page.locator('button[data-id="invite-link-groups"]')).toHaveText(/1 group/)

      await menu.getInviteLink()
      link = await menu.readInviteLink()
      await expect(owner.page.locator('.antiPopup', { hasText: link })).toContainText('1 group')
      await menu.clickOnCloseInvite()
    } finally {
      await owner.context.close()
    }

    // A new person signs in on the join page with an existing account
    await withRequest(playwright, async (request) => {
      await new ApiEndpoint(request).createAccount(user.email, user.password, user.firstName, user.lastName)
    })
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await (await page.goto(link))?.finished()
      await new SignInJoinPage(page).join(user)
      await expect(new LeftSideMenuPage(page).profileButton()).toBeVisible({ timeout: 60_000 })
    } finally {
      await context.close()
    }

    await expectGroupAccess(playwright, user, true)
  })

  test('A guest joining by an invite with a group gets it on the first sign-in, not at join', async ({
    browser,
    playwright
  }) => {
    test.setTimeout(180_000)
    const guest = generateUser()

    await withRequest(playwright, async (request) => {
      const api = new ApiEndpoint(request)
      await api.createAccount(guest.email, guest.password, guest.firstName, guest.lastName)
      const inviteId = await api.createWorkspaceInvite(
        PlatformUser,
        OWNER_PASSWORD,
        PlatformWs,
        AccountRole.Guest,
        fixture.access
      )
      await api.joinWorkspace(guest.email, guest.password, inviteId, PlatformWs)
    })

    // Joined, but the employee is not activated yet: the groups wait for the first workbench connect
    await withRequest(playwright, async (request) => {
      const owner = await connectOwnerRest(request)
      const client = await connectRest(request, guest)
      expect(await groupMembers(owner, fixture.group)).not.toContain(client.account.uuid)
      expect(await readsChannel(client, fixture.channel)).toBe(false)
    })

    // A later sign-in, with a token issued after the join, still applies the groups of the invite
    const { page, context } = await loginAs(browser, guest)
    try {
      await (await page.goto(`${PlatformURI}/workbench/${PlatformWs}`))?.finished()
      await expect(new LeftSideMenuPage(page).profileButton()).toBeVisible({ timeout: 60_000 })
    } finally {
      await context.close()
    }

    await expectGroupAccess(playwright, guest, true)
  })

  test('A member without the maintainer role can not create an invite with groups', async ({ browser, playwright }) => {
    test.setTimeout(300_000)
    const member = generateUser()
    await createWorkspaceMember(playwright, browser, member, AccountRole.User)

    await withRequest(playwright, async (request) => {
      const api = new ApiEndpoint(request)
      await expect(
        api.createWorkspaceInvite(member.email, member.password, PlatformWs, AccountRole.Guest, fixture.access)
      ).rejects.toThrow(/Forbidden/)

      // Nor can the member create the access document itself
      const client = await connectRest(request, member)
      const create = client.factory.createTxCreateDoc(core.class.InviteAccess, core.space.UserGroups, {
        groups: [fixture.group]
      })
      expect((await client.tx(create)).error).toContain(FORBIDDEN)

      // The same member may still invite without groups
      await expect(
        api.createWorkspaceInvite(member.email, member.password, PlatformWs, AccountRole.Guest)
      ).resolves.toEqual(expect.any(String))
    })
  })
})
