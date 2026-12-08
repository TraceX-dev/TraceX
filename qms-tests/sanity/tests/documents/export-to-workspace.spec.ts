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

import { type Class, type Doc, type Ref } from '@hcengineering/core'
import { expect, type Page, test } from '@playwright/test'
import { allure } from 'allure-playwright'
import { grantWorkspacePermission, WorkspaceRestClient } from '../API/workspace-rest-client'
import { DocumentContentPage } from '../model/documents/document-content-page'
import { DocumentTreePage } from '../model/documents/document-tree-page'
import { DocumentsPage } from '../model/documents/documents-page'
import { ExportToWorkspacePopup } from '../model/documents/export-to-workspace-popup'
import { NewDocument } from '../model/types'
import {
  attachScreenshot,
  ExportTargetWorkspace,
  generateId,
  HomepageURI,
  PlatformPassword,
  PlatformSetting,
  PlatformURI,
  PlatformUser
} from '../utils'
import { prepareDocumentStep } from './common-documents-steps'

const ControlledDocument = 'documents:class:ControlledDocument' as Ref<Class<Doc>>
const DocumentMeta = 'documents:class:DocumentMeta' as Ref<Class<Doc>>
const ProjectMeta = 'documents:class:ProjectMeta' as Ref<Class<Doc>>
const ProjectDocument = 'documents:class:ProjectDocument' as Ref<Class<Doc>>
const DocumentTemplateMixin = 'documents:mixin:DocumentTemplate'
const FolderId = 'documents:ids:Folder'

const SourceSpace = 'Quality documents'
const SourceTemplate = 'HR (HR)'
// Freshly created documents are drafts: the default "effective only" filter would skip them.
const exportOptions = { workspace: ExportTargetWorkspace, filter: 'All documents' } as const

type AnyDoc = Doc & Record<string, any>

async function connectTarget (page: Page): Promise<WorkspaceRestClient> {
  return await WorkspaceRestClient.connect(page.request, PlatformUser, PlatformPassword, ExportTargetWorkspace)
}

/** The export runs in the background: wait until the document shows up in the target workspace. */
async function waitForImported (target: WorkspaceRestClient, title: string): Promise<AnyDoc> {
  let found: AnyDoc | undefined
  await expect
    .poll(
      async () => {
        found = (await target.findOne(ControlledDocument, { title })) as AnyDoc | undefined
        return found !== undefined
      },
      { message: `"${title}" is imported into ${ExportTargetWorkspace}`, timeout: 60_000 }
    )
    .toBe(true)
  return found as AnyDoc
}

/** Titles of the folders a target document is listed under, from the closest one up. */
async function folderPath (target: WorkspaceRestClient, document: AnyDoc): Promise<string[]> {
  const path: string[] = []
  let meta: string | undefined = document.attachedTo
  while (meta !== undefined) {
    const entry = (await target.findOne(ProjectMeta, { meta })) as AnyDoc | undefined
    expect(entry, `a tree entry exists for ${meta}`).toBeDefined()
    meta = entry?.parent
    if (meta === undefined || meta === 'documents:ids:NoParent') break
    const folder = (await target.findOne(DocumentMeta, { _id: meta as Ref<Doc> })) as AnyDoc | undefined
    path.push(folder?.title)
  }
  return path
}

test.use({
  storageState: PlatformSetting
})

test.describe('QMS. Export documents to another workspace', () => {
  test.beforeAll(async ({ browser, request }) => {
    await grantWorkspacePermission(request, PlatformUser, ExportTargetWorkspace, 'ImportDocument')
    const context = await browser.newContext({ storageState: PlatformSetting })
    try {
      const page = await context.newPage()
      // The first workbench visit initializes the importing user's workspace-local employee.
      await page.goto(`${PlatformURI}/workbench/${ExportTargetWorkspace}/documents`)
      await expect(new DocumentsPage(page).buttonCreateDocument).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test.beforeEach(async ({ page }) => {
    await (await page.goto(`${PlatformURI}/${HomepageURI}`))?.finished()
  })

  test('A template shared by documents exported separately is imported only once', async ({ page }) => {
    test.setTimeout(240_000)
    await allure.description(
      'Requirement\nThe template of an exported document is imported only if an earlier export did not import it'
    )
    const id = generateId(6)
    const documents: NewDocument[] = ['A', 'B'].map((suffix) => ({
      template: SourceTemplate,
      title: `Export shared template ${suffix} ${id}`,
      description: 'Document sharing its template with another exported document'
    }))
    const content = new DocumentContentPage(page)

    await test.step('1. Create two documents from the same template', async () => {
      for (const [index, document] of documents.entries()) {
        await prepareDocumentStep(page, document, index + 1)
        await content.checkDocumentTitle(document.title)
      }
    })

    const source = await WorkspaceRestClient.connect(page.request, PlatformUser)
    const sourceDocument = (await source.findOne(ControlledDocument, { title: documents[0].title })) as AnyDoc
    const sourceTemplate = (await source.findOne(ControlledDocument, { _id: sourceDocument.template })) as AnyDoc
    // Model templates (predefined ids) are never exported, they would not exercise the fix.
    expect(sourceTemplate._id, 'the template is a workspace document').not.toContain(':')

    const target = await connectTarget(page)
    const popup = new ExportToWorkspacePopup(page)
    await test.step('2. Export each document separately', async () => {
      for (const document of documents) {
        await popup.exportDocument(document.title, exportOptions)
        await waitForImported(target, document.title)
      }
    })

    await test.step('3. Both documents use the single imported template', async () => {
      const [first, second] = await Promise.all(documents.map(async (d) => await waitForImported(target, d.title)))
      expect(first.template).toBeDefined()
      expect(second.template).toBe(first.template)

      const templates = await target.findAll(ControlledDocument, {
        title: sourceTemplate.title,
        [DocumentTemplateMixin]: { $exists: true }
      })
      expect(templates.map((t) => t._id)).toEqual([first.template])
    })
  })

  test('A document exported from a nested folder is listed under that folder', async ({ page }) => {
    test.setTimeout(240_000)
    await allure.description(
      'Requirement\nAn exported document is shown in the left panel of the target workspace, in the same folders'
    )
    const id = generateId(6)
    const parentFolder = `design ${id}`
    const childFolder = `usability ${id}`
    const documents: NewDocument[] = ['A', 'B'].map((suffix) => ({
      template: SourceTemplate,
      title: `Export nested ${suffix} ${id}`,
      description: 'Document inside a nested folder'
    }))
    const tree = new DocumentTreePage(page)

    await test.step('1. Create nested folders with two documents', async () => {
      await tree.createFolderInSpace(SourceSpace, parentFolder)
      await tree.createChildFolder(parentFolder, childFolder)
      for (const document of documents) {
        await tree.createChildDocument(childFolder, document)
        await new DocumentContentPage(page).checkDocumentTitle(document.title)
      }
    })

    const target = await connectTarget(page)
    const popup = new ExportToWorkspacePopup(page)
    await test.step('2. Export each document separately', async () => {
      for (const document of documents) {
        await popup.exportDocument(document.title, exportOptions)
        await waitForImported(target, document.title)
      }
    })

    await test.step('3. The folders are imported once, with their tree entries', async () => {
      for (const folder of [parentFolder, childFolder]) {
        const metas = await target.findAll(DocumentMeta, { title: folder })
        expect(metas, `"${folder}" is imported once`).toHaveLength(1)
        const entries = await target.findAll(ProjectMeta, { meta: metas[0]._id })
        expect(entries, `"${folder}" has one tree entry`).toHaveLength(1)
        const folderEntries = await target.findAll(ProjectDocument, {
          attachedTo: entries[0]._id,
          document: FolderId
        })
        expect(folderEntries, `"${folder}" is listed as a folder`).toHaveLength(1)
      }
      for (const document of documents) {
        const imported = await waitForImported(target, document.title)
        expect(await folderPath(target, imported)).toEqual([childFolder, parentFolder])
      }
    })

    await test.step('4. The documents are visible in the left panel of the target workspace', async () => {
      await (await page.goto(`${PlatformURI}/workbench/${ExportTargetWorkspace}/documents`))?.finished()
      const targetTree = new DocumentTreePage(page)
      await targetTree.checkTreeItemVisible(parentFolder)
      await targetTree.checkTreeItemVisible(childFolder)
      for (const document of documents) {
        await targetTree.checkTreeItemVisible(document.title)
      }
      await attachScreenshot('export-to-workspace_nested_folders.png', page)
    })
  })

  test('Exporting an already imported document again skips it', async ({ page }) => {
    test.setTimeout(180_000)
    await allure.description('Requirement\nA document already imported by an earlier export is skipped by default')
    // The shared auth setup disables toast notifications for other UI tests.
    await page.evaluate(() => {
      localStorage.setItem('#platform.notification.timeout', '60000')
    })
    const document: NewDocument = {
      template: SourceTemplate,
      title: `Export twice ${generateId(6)}`,
      description: 'Document exported twice'
    }

    await prepareDocumentStep(page, document)
    await new DocumentContentPage(page).checkDocumentTitle(document.title)

    const target = await connectTarget(page)
    const popup = new ExportToWorkspacePopup(page)
    await test.step('1. Export the document', async () => {
      await popup.exportDocument(document.title, exportOptions)
      await waitForImported(target, document.title)
    })

    await test.step('2. Export it again: nothing is exported', async () => {
      await popup.exportDocument(document.title, exportOptions)
      await expect(page.getByText('Nothing to export', { exact: true })).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText(/Already imported, skipped: 1/)).toBeVisible()
      await attachScreenshot('export-to-workspace_already_imported.png', page)
    })

    await test.step('3. The target workspace has a single copy of the document', async () => {
      const copies = await target.findAll(ControlledDocument, { title: document.title })
      expect(copies).toHaveLength(1)
    })
  })
})
