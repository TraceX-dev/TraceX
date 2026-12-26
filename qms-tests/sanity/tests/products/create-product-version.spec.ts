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

import { type APIRequestContext, type Browser, expect, type Page, request, test } from '@playwright/test'
import { allure } from 'allure-playwright'

import { CreateProductVersionDialog } from '../model/products/create-product-version-dialog'
import { ServerMessages } from '../model/server-messages'
import { attachScreenshot, PlatformSetting } from '../utils'
import {
  type Clients,
  connectClients,
  createNextVersion,
  getVersions,
  prepareCardChangeControl,
  prepareDocumentChangeControl,
  ProductVersionState
} from './change-control-data'

/**
 * A new product version is created from the latest one, and the latest one becomes released.
 * The product has a released version 1.0.0 and the latest active version 1.1.0.
 */

async function openAsOwner (browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: PlatformSetting })
  return await context.newPage()
}

test.describe('QMS. Products. Create a product version', () => {
  let clients: Clients
  // The `request` fixture of `beforeAll` is closed before the tests run, and the clients are used in the tests too.
  let api: APIRequestContext

  test.beforeAll(async () => {
    api = await request.newContext()
    clients = await connectClients(api)
  })

  test.afterAll(async () => {
    await api?.dispose()
  })

  test('The previous version is released', async ({ browser }) => {
    const data = await prepareDocumentChangeControl(clients)
    const page = await openAsOwner(browser)
    const dialog = new CreateProductVersionDialog(page)

    await dialog.open(data.product)
    await dialog.checkVersion('1.2.0', `${data.productName} 1.1.0`)
    await dialog.selectChangeControl(data.rightChangeControl.label)
    await dialog.create()
    await dialog.checkCreated()

    expect(await getVersions(clients.user1, data.product)).toEqual([
      { name: '1.0.0', parent: undefined, state: ProductVersionState.Released },
      { name: '1.1.0', parent: '1.0.0', state: ProductVersionState.Released },
      { name: '1.2.0', parent: '1.1.0', state: ProductVersionState.Active }
    ])
    await page.context().close()
  })

  test('A version is not created from an outdated parent', async ({ browser }) => {
    await allure.description(
      'TK-688: another version is created while the dialog is open, and the dialog does not know about it yet'
    )
    const data = await prepareDocumentChangeControl(clients)
    const page = await openAsOwner(browser)
    const messages = await ServerMessages.intercept(page)
    const dialog = new CreateProductVersionDialog(page)

    await test.step('1. Fill in the dialog', async () => {
      await dialog.open(data.product)
      await dialog.checkVersion('1.2.0', `${data.productName} 1.1.0`)
      await dialog.selectChangeControl(data.rightChangeControl.label)
    })

    await test.step('2. Another user creates version 1.1.1, the dialog is outdated', async () => {
      messages.hold()
      await createNextVersion(clients.user1, data.product, data.latest, { major: 1, minor: 1, patch: 1 })
      await dialog.checkVersion('1.2.0', `${data.productName} 1.1.0`)
    })

    await test.step('3. The version is rejected, the dialog shows the actual parent', async () => {
      // The parent is fixed at the click. The dialog needs answers of the server to go on, so let them through.
      await dialog.create()
      messages.release()
      await expect(dialog.error).toBeVisible()
      await dialog.checkVersion('1.2.0', `${data.productName} 1.1.1`)
      await attachScreenshot('product-version-outdated-parent.png', page)
      expect(await getVersions(clients.user1, data.product)).toEqual([
        { name: '1.0.0', parent: undefined, state: ProductVersionState.Released },
        { name: '1.1.0', parent: '1.0.0', state: ProductVersionState.Released },
        { name: '1.1.1', parent: '1.1.0', state: ProductVersionState.Active }
      ])
    })

    await test.step('4. The second attempt creates the version from the actual parent', async () => {
      await dialog.create()
      await dialog.checkCreated()
      expect(await getVersions(clients.user1, data.product)).toEqual([
        { name: '1.0.0', parent: undefined, state: ProductVersionState.Released },
        { name: '1.1.0', parent: '1.0.0', state: ProductVersionState.Released },
        { name: '1.1.1', parent: '1.1.0', state: ProductVersionState.Released },
        { name: '1.2.0', parent: '1.1.1', state: ProductVersionState.Active }
      ])
    })

    await page.context().close()
  })

  test('Cards of other versions are not offered when a card belongs to one version only', async ({ browser }) => {
    const data = await prepareCardChangeControl(clients, '1:1')
    const page = await openAsOwner(browser)
    const dialog = new CreateProductVersionDialog(page)

    await dialog.open(data.product)
    await dialog.openChangeControlPicker()
    await expect(dialog.popup.locator('button', { hasText: data.rightChangeControl.label })).toBeVisible()
    await expect(dialog.popup.locator('button', { hasText: data.releasedChangeControl.label })).toHaveCount(0)
    await expect(dialog.popup.locator('button', { hasText: data.wrongChangeControl.label })).toHaveCount(0)
    await page.context().close()
  })
})
