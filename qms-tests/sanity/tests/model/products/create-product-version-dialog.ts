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

import { expect, type Locator, type Page } from '@playwright/test'

import { HomepageURI, PlatformURI } from '../../utils'

/** The dialog that creates a product version (`CreateProductVersion`), opened from the product panel. */
export class CreateProductVersionDialog {
  readonly page: Page
  readonly openButton: Locator
  readonly form: Locator
  readonly versionNumber: Locator
  readonly createButton: Locator
  readonly popup: Locator
  readonly error: Locator

  constructor (page: Page) {
    this.page = page
    this.openButton = page.locator('button[id="products:string:CreateProductVersion"]')
    this.form = page.locator('form[id="products:string:CreateProductVersion"]')
    this.versionNumber = this.form.locator('div.heading-medium-20')
    this.createButton = this.form.locator('button', { hasText: /^\s*Create\s*$/ })
    this.popup = page.locator('div.selectPopup')
    this.error = this.form.getByText('Product versions have changed')
  }

  async open (productId: string): Promise<void> {
    const panel = encodeURIComponent(`products:component:EditProduct|${productId}|products:class:Product|content`)
    await (await this.page.goto(`${PlatformURI}/${HomepageURI}/products/products#${panel}`))?.finished()
    await this.openButton.click()
    await expect(this.form).toBeVisible()
  }

  /** Checks the number of the new version and the parent it will be created from. */
  async checkVersion (version: string, parentName: string): Promise<void> {
    await expect(this.form.locator('button', { hasText: parentName })).toBeVisible()
    await expect(this.versionNumber).toHaveText(version)
  }

  async openChangeControlPicker (): Promise<void> {
    await this.form.locator('button', { hasText: /^\s*Change control\s*$/ }).click()
    await expect(this.popup).toBeVisible()
  }

  async selectChangeControl (label: string): Promise<void> {
    await this.openChangeControlPicker()
    await this.popup.locator('button', { hasText: label }).first().click()
    await expect(this.popup).toBeHidden()
    await expect(this.form.locator('button', { hasText: label })).toBeVisible()
  }

  async create (): Promise<void> {
    await expect(this.createButton).toBeEnabled()
    await this.createButton.click()
  }

  async checkCreated (): Promise<void> {
    await expect(this.form).toBeHidden()
  }
}
