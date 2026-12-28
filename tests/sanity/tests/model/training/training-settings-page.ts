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
import { PlatformURI, PlatformWs } from '../../utils'

export class TrainingSettingsPage {
  readonly page: Page

  constructor (page: Page) {
    this.page = page
  }

  profileButton = (): Locator => this.page.locator('#profile-button')
  settingsMenuItem = (): Locator => this.page.getByRole('button', { name: 'Settings', exact: true })
  trainingsMenuItem = (): Locator =>
    this.page.locator('#navGroup-setting').getByRole('button', { name: 'Trainings', exact: true })
  roleButton = (roleName: string): Locator => this.page.getByTestId(`training-role-${roleName}`)
  userSearchInput = (): Locator => this.page.getByPlaceholder('Search...', { exact: true })
  userPopupItem = (userName: string): Locator =>
    this.page.locator('.selectPopup button.menu-item', { hasText: userName })

  async openTrainingsSettings (): Promise<void> {
    await (await this.page.goto(`${PlatformURI}/workbench/${PlatformWs}`))?.finished()
    await expect(this.profileButton()).toBeVisible()
    await this.profileButton().click()
    await this.settingsMenuItem().click()
    await this.trainingsMenuItem().click()
  }

  async ensureRoleMember (roleName: string, userName: string): Promise<void> {
    const roleButton = this.roleButton(roleName)
    await expect(roleButton).toBeVisible()
    if ((await roleButton.getByText(userName).count()) > 0) {
      return
    }

    await roleButton.click()
    await expect(this.userSearchInput()).toBeVisible()
    await this.userSearchInput().fill(userName.split(' ')[0])
    await this.userPopupItem(userName).click()
    await this.page.keyboard.press('Escape')
    await expect(this.userSearchInput()).toBeHidden()
    await expect(roleButton).toContainText(userName)
    await this.page.waitForTimeout(1000)
    await this.page.reload()
    await expect(this.roleButton(roleName)).toContainText(userName)
  }
}
