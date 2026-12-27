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
import { generateId, PlatformSetting, PlatformURI } from '../utils'
import { LeftSideMenuPage } from '../model/left-side-menu-page'
import { DocumentsPage } from '../model/documents/documents-page'
import { DocumentContentPage } from '../model/documents/document-content-page'
import { StoredContentPage } from '../model/documents/stored-content-page'

test.use({
  storageState: PlatformSetting
})

/** Collects errors thrown by the attribute validators of the editor schema. */
function watchValidationErrors (page: Page): string[] {
  const errors: string[] = []
  const add = (text: string): void => {
    if (text.includes('Expected one of')) errors.push(text)
  }
  page.on('pageerror', (error) => {
    add(error.message)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') add(message.text())
  })
  return errors
}

// A document with an attribute value the editor schema rejects used to open read-only, with the
// rejected cells missing, and pasting such content was silently dropped.
test.describe('Attribute values the editor does not accept', () => {
  let documentUrl: string

  test.beforeEach(async ({ page }) => {
    await (await page.goto(`${PlatformURI}/workbench/sanity-ws`))?.finished()
    const title = `Validation document ${generateId(6)}`
    const documentsPage = new DocumentsPage(page)
    await new LeftSideMenuPage(page).clickDocuments()
    await documentsPage.clickOnButtonCreateDocument()
    await documentsPage.createDocument({ title, space: 'Default' })
    await documentsPage.openDocument(title)
    await new DocumentContentPage(page).checkDocumentTitle(title)
    documentUrl = page.url()
  })

  test('Pasted table with foreign cell alignments is kept and stays editable', async ({ page }) => {
    const errors = watchValidationErrors(page)
    const content = new StoredContentPage(page)

    await test.step('Paste a table like the ones from Word and Google Docs', async () => {
      await content.pasteHtml(
        '<table><tbody><tr>' +
          '<td style="text-align:start"><p>Cell start</p></td>' +
          '<td style="text-align:end"><p>Cell end</p></td>' +
          '<td style="text-align:justify"><p>Cell justify</p></td>' +
          '</tr></tbody></table><p>After table</p>',
        'Cell start Cell end Cell justify After table'
      )
      await expect(content.cell('Cell start')).toBeVisible()
      await expect(content.cell('Cell end')).toHaveCSS('text-align', 'right')
      await expect(content.cell('Cell justify')).toHaveCSS('text-align', 'justify')
      await expect(content.editor()).toContainText('After table')
      expect(await content.storedCellAligns()).toEqual([null, 'right', 'justify'])
      await content.waitSynced()
    })

    await test.step('The document is editable after a reload', async () => {
      await page.reload()
      await expect(content.cell('Cell start')).toBeVisible()
      await expect(content.cell('Cell justify')).toHaveCSS('text-align', 'justify')
      await content.typeAtEnd(' typed after reload')
    })

    expect(errors).toEqual([])
  })

  test('Document saved with invalid cell alignments opens complete and editable', async ({ page, context }) => {
    // The server repairs a document when it loads it, i.e. only after it has unloaded the open one.
    test.setTimeout(180_000)
    const content = new StoredContentPage(page)

    await test.step('Store the values an old version could have saved', async () => {
      await content.pasteHtml(
        '<table><tbody><tr><td><p>Cell one</p></td><td><p>Cell two</p></td><td><p>Cell three</p></td></tr></tbody></table>' +
          '<p>After table</p>',
        'Cell one Cell two Cell three After table'
      )
      await expect(content.cell('Cell three')).toBeVisible()
      await content.waitSynced()
      await content.storeCellAligns(['start', 'end', 'bogus'])
    })

    await test.step('Make sure the server has the invalid values', async () => {
      // Without this check the test would also pass if the values had never left the first page.
      const secondPage = await context.newPage()
      const secondContent = new StoredContentPage(secondPage)
      await secondPage.goto(documentUrl)
      await expect
        .poll(async () => await secondContent.storedCellAligns().catch(() => []), { timeout: 30_000 })
        .toEqual(['start', 'end', 'bogus'])
      await secondPage.close()
    })

    let errors: string[] = []
    const reopened = await context.newPage()
    const reopenedContent = new StoredContentPage(reopened)

    await test.step('Reopen the document once the server has unloaded it', async () => {
      await page.close()
      errors = watchValidationErrors(reopened)
      await expect(async () => {
        // An open page keeps the document loaded, so leave it between the attempts.
        await reopened.goto('about:blank')
        await reopened.waitForTimeout(5000)
        errors.length = 0
        await reopened.goto(documentUrl)
        await expect(reopenedContent.editor()).toBeVisible()
        await expect
          .poll(async () => await reopenedContent.storedCellAligns(), { timeout: 5000 })
          .toEqual([null, 'right', null])
      }).toPass({ timeout: 90_000 })
    })

    await test.step('Everything is shown and can be edited', async () => {
      for (const text of ['Cell one', 'Cell two', 'Cell three']) {
        await expect(reopenedContent.cell(text)).toBeVisible()
      }
      await expect(reopenedContent.cell('Cell two')).toHaveCSS('text-align', 'right')
      await reopenedContent.typeAtEnd(' typed after repair')
      await reopenedContent.waitSynced()

      await reopened.reload()
      await expect(reopenedContent.editor()).toContainText('typed after repair')
      await reopenedContent.checkEditable()
    })

    expect(errors).toEqual([])
  })
})
