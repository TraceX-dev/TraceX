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

export type ExportDocumentsFilter =
  'Export only effective documents' | 'All documents except archived and obsolete' | 'All documents'

export type ExistingDocumentsMode = 'Skip' | 'Create a new draft version if changed'

export interface ExportToWorkspaceOptions {
  workspace: string
  filter?: ExportDocumentsFilter
  existingDocuments?: ExistingDocumentsMode
}

/** "Export to another workspace" dialog, opened from a document of the controlled documents tree. */
export class ExportToWorkspacePopup extends CommonPage {
  readonly page: Page
  readonly popup: Locator
  readonly buttonTargetWorkspace: Locator
  readonly buttonDocumentsFilter: Locator
  readonly buttonExistingDocuments: Locator
  readonly buttonExport: Locator

  constructor (page: Page) {
    super()
    this.page = page
    this.popup = page.locator('form.antiCard', { hasText: 'Export to another workspace' })
    this.buttonTargetWorkspace = this.popup.locator('[data-id="export-target-workspace"]')
    this.buttonDocumentsFilter = this.popup.getByRole('button', { name: 'Export only effective documents' })
    this.buttonExistingDocuments = this.popup.getByRole('button', { name: 'Skip', exact: true })
    this.buttonExport = this.popup.getByRole('button', { name: 'Export', exact: true })
  }

  /** Opens the dialog from the more-actions menu of a document of the left tree. */
  async open (documentTitle: string): Promise<void> {
    const item = this.page.locator('button.hulyNavItem-container > span[class*="label"]', { hasText: documentTitle })
    await item.hover()
    await item.locator('xpath=..').locator('div[class*="actions"]:not([class*="arrow"])').click()
    // The tree entry and its document may both offer the action: either opens the same dialog.
    await this.page
      .locator('div[class$="opup"] span[class*="label"]', { hasText: 'Export to another workspace' })
      .first()
      .click()
    await expect(this.popup).toBeVisible()
  }

  async exportTo (options: ExportToWorkspaceOptions): Promise<void> {
    const menu = this.page.locator('div.selectPopup')
    await this.buttonTargetWorkspace.click()
    await menu.getByRole('button', { name: options.workspace, exact: true }).click()

    if (options.filter !== undefined && options.filter !== 'Export only effective documents') {
      await this.buttonDocumentsFilter.click()
      await menu.getByRole('button', { name: options.filter, exact: true }).click()
    }
    if (options.existingDocuments !== undefined && options.existingDocuments !== 'Skip') {
      await this.buttonExistingDocuments.click()
      await menu.getByRole('button', { name: options.existingDocuments, exact: true }).click()
    }

    await this.buttonExport.click()
    await expect(this.popup).toBeHidden()
  }

  /** Exports one document of the left tree. The export runs in the background after the dialog closes. */
  async exportDocument (documentTitle: string, options: ExportToWorkspaceOptions): Promise<void> {
    await this.open(documentTitle)
    await this.exportTo(options)
  }
}
