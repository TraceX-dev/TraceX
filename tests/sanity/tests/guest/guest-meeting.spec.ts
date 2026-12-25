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

import { expect, test, type Page } from '@playwright/test'
import { PlatformURI } from '../utils'

/** An address on the origin of the front, so that the browser sends no preflight requests. */
const SERVICE = `${PlatformURI}/love-service`
const INVITE = 'workspace.invite.secret'
const SESSION = 'workspace.guest.secret'
const MEETING = { organization: 'Medica Devices', meetingStatus: 'active', now: Date.now(), consentVersion: '1' }

interface Answer {
  status?: number
  body?: object
}

type Endpoint = 'open' | 'request' | 'status' | 'cancel'

/**
 * The page of a guest without an account. The test environment has no love service and no media server, so the answers
 * of the service are given by the test: the last one of a list is repeated.
 */
class GuestService {
  readonly requests: Array<{ endpoint: Endpoint, body: any }> = []
  readonly answers: Record<Endpoint, Answer[]> = {
    open: [{ body: MEETING }],
    request: [{ body: { session: SESSION } }],
    status: [{ body: { status: 'waiting' } }],
    cancel: [{ body: {} }]
  }

  async install (page: Page): Promise<void> {
    await page.route('**/config*.json', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), LOVE_ENDPOINT: SERVICE } })
    })
    await page.route(`${SERVICE}/guest/*`, async (route) => {
      const endpoint = new URL(route.request().url()).pathname.split('/').pop() as Endpoint
      this.requests.push({ endpoint, body: route.request().postDataJSON() })
      const answers = this.answers[endpoint]
      const answer = answers.length > 1 ? (answers.shift() as Answer) : answers[0]
      await route.fulfill({ status: answer.status ?? 200, json: answer.body ?? {} })
    })
  }

  sent (endpoint: Endpoint): any[] {
    return this.requests.filter((it) => it.endpoint === endpoint).map((it) => it.body)
  }
}

async function askToJoin (page: Page, name: string): Promise<void> {
  await page.locator('#guest-name').fill(name)
  await page.getByTestId('guest-page-consent').check()
  await page.getByTestId('guest-page-ask').click()
}

test.describe('page for guests of a meeting', () => {
  let service: GuestService

  test.beforeEach(async ({ page }) => {
    service = new GuestService()
    await service.install(page)
  })

  test('takes the invite out of the address and asks for a consent', async ({ page }) => {
    await page.goto(`${PlatformURI}/meetings#i=${INVITE}`)
    await expect(page.getByTestId('guest-page-form')).toBeVisible()
    await expect(page.getByTestId('guest-page-form')).toContainText('Medica Devices')
    expect(page.url()).not.toContain(INVITE)
    expect(service.sent('open')[0]).toEqual({ invite: INVITE })

    await page.locator('#guest-name').fill('Anna Weber')
    await expect(page.getByTestId('guest-page-ask')).toBeDisabled()
    await page.getByTestId('guest-page-consent').check()
    await expect(page.getByTestId('guest-page-ask')).toBeEnabled()
    expect(service.sent('request')).toEqual([])
  })

  test('keeps waiting after a reload and lets the guest withdraw the request', async ({ page }) => {
    await page.goto(`${PlatformURI}/meetings#i=${INVITE}`)
    await askToJoin(page, 'Anna Weber')
    await expect(page.getByTestId('guest-page-waiting')).toBeVisible()
    expect(service.sent('request')).toEqual([{ invite: INVITE, name: 'Anna Weber', consentVersion: '1' }])

    await page.reload()
    await expect(page.getByTestId('guest-page-waiting')).toBeVisible()
    await page.getByTestId('guest-page-action').click()
    await expect(page.getByTestId('guest-page-form')).toBeVisible()
    expect(service.sent('cancel')).toEqual([{ session: SESSION }])
    expect(service.sent('request')).toHaveLength(1)
  })

  for (const status of ['denied', 'removed']) {
    test(`tells the guest about the decision: ${status}`, async ({ page }) => {
      service.answers.status = [{ body: { status: 'waiting' } }, { body: { status } }]
      await page.goto(`${PlatformURI}/meetings#i=${INVITE}`)
      await askToJoin(page, 'Anna Weber')
      await expect(page.getByTestId(`guest-page-${status}`)).toBeVisible()
    })
  }

  test('tells that a revoked link does not work', async ({ page }) => {
    service.answers.open = [{ status: 404, body: { error: 'invalid-invite' } }]
    await page.goto(`${PlatformURI}/meetings#i=${INVITE}`)
    await expect(page.getByTestId('guest-page-invalid')).toBeVisible()
  })

  test('forbids other sites to embed the page', async ({ request }) => {
    const headers = (await request.get(`${PlatformURI}/meetings`)).headers()
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  })
})
