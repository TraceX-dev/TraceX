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
import { CommonPage } from '../common-page'
import { NewDocument } from '../types'
import { DocumentsPage } from './documents-page'

/** Folders and documents of the controlled documents tree (left panel). */
export class DocumentTreePage extends CommonPage {
  readonly page: Page
  readonly folderPopup: Locator
  readonly inputFolderName: Locator
  readonly buttonCreateFolder: Locator

  constructor (page: Page) {
    super()
    this.page = page
    this.folderPopup = page.locator('form.antiCard', { hasText: /Create new folder|Create child folder/ })
    this.inputFolderName = this.folderPopup.getByPlaceholder('Name')
    this.buttonCreateFolder = this.folderPopup.getByRole('button', { name: 'Create', exact: true })
  }

  treeItem (label: string): Locator {
    return this.page.locator('button.hulyNavItem-container > span[class*="label"]', { hasText: label })
  }

  async createFolderInSpace (spaceName: string, folderName: string): Promise<void> {
    const header = this.page
      .locator('.hulyNavGroup-header')
      .filter({ has: this.page.getByRole('button', { name: spaceName, exact: true }) })
    await header.hover()
    await header.locator('.hulyNavGroup-header__actions > button').last().click()
    await this.page.getByRole('button', { name: 'Create new folder' }).click()
    await this.fillFolderName(folderName)
  }

  async createChildFolder (parentFolder: string, folderName: string): Promise<void> {
    await this.executeItemAction(parentFolder, 'Create child folder')
    await this.fillFolderName(folderName)
  }

  /** Creates a draft document inside a folder, from its "Create child document" action. */
  async createChildDocument (folderName: string, document: NewDocument): Promise<void> {
    await this.executeItemAction(folderName, 'Create child document')
    // The wizard opens on the template step, with the folder as location.
    await new DocumentsPage(this.page).createDocument(document, true)
  }

  async checkTreeItemVisible (label: string): Promise<void> {
    await expect(this.treeItem(label).first()).toBeVisible()
  }

  private async executeItemAction (label: string, action: string): Promise<void> {
    const item = this.treeItem(label)
    await item.hover()
    await item.locator('xpath=..').locator('div[class*="actions"]:not([class*="arrow"])').click()
    await this.selectFromDropdown(this.page, action)
  }

  private async fillFolderName (folderName: string): Promise<void> {
    await expect(this.folderPopup).toBeVisible()
    await this.inputFolderName.fill(folderName)
    await this.buttonCreateFolder.click()
    await expect(this.folderPopup).toBeHidden()
    await this.checkTreeItemVisible(folderName)
  }
}
