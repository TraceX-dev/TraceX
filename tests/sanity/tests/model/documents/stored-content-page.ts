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
import { type Locator, type Page, expect } from '@playwright/test'
import { CommonPage } from '../common-page'

/** Works with the content of a document as it is stored, next to what the editor shows. */
export class StoredContentPage extends CommonPage {
  readonly page: Page

  constructor (page: Page) {
    super(page)
    this.page = page
  }

  readonly editor = (): Locator => this.page.locator('div.textInput div.tiptap')
  // Every table also has a hidden copy for printing, outside of the scroller.
  readonly cell = (text: string): Locator => this.editor().locator('div.table-scroller td', { hasText: text })

  async checkEditable (): Promise<void> {
    await expect(this.editor()).toHaveJSProperty('contentEditable', 'true')
  }

  /** Paste HTML as if another application had put it on the clipboard. */
  async pasteHtml (html: string, text: string): Promise<void> {
    await this.checkEditable()
    await this.editor().click()
    await this.editor().press('ControlOrMeta+End')
    await this.editor().evaluate(
      (dom, { html, text }) => {
        const data = new DataTransfer()
        data.setData('text/html', html)
        data.setData('text/plain', text)
        dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      },
      { html, text }
    )
  }

  async typeAtEnd (text: string): Promise<void> {
    await this.checkEditable()
    await this.editor().click()
    await this.editor().press('ControlOrMeta+End')
    await this.editor().pressSequentially(text)
    await expect(this.editor()).toContainText(text)
  }

  /** Wait until the server has confirmed every local change. */
  async waitSynced (): Promise<void> {
    await expect
      .poll(
        async () =>
          await this.editor().evaluate((dom) => {
            const extensions: any[] = (dom as any).editor.extensionManager.extensions
            const caret = extensions.find((extension) => extension.name === 'collaborationCaret')
            return caret.options.provider.hasUnsyncedChanges as boolean
          })
      )
      .toBe(false)
  }

  /** `textAlign` of the table cells in the shared document, whether the editor accepts it or not. */
  async storedCellAligns (): Promise<Array<string | null>> {
    return await this.editor().evaluate((dom) => {
      const extensions: any[] = (dom as any).editor.extensionManager.extensions
      const { document, field } = extensions.find((extension) => extension.name === 'collaboration').options
      const aligns: Array<string | null> = []
      const visit = (parent: any): void => {
        for (const child of parent.toArray()) {
          if (child.nodeName === undefined) continue
          if (child.nodeName === 'tableCell') aligns.push(child.getAttribute('textAlign') ?? null)
          visit(child)
        }
      }
      visit(document.getXmlFragment(field))
      return aligns
    })
  }

  /**
   * Store cell alignments the way documents saved before attribute validation have them. The editor
   * cannot write such values, so it is detached first and the shared document is changed directly.
   */
  async storeCellAligns (aligns: string[]): Promise<void> {
    await this.editor().evaluate((dom, aligns) => {
      const editor = (dom as any).editor
      const extensions: any[] = editor.extensionManager.extensions
      const { document, field } = extensions.find((extension) => extension.name === 'collaboration').options
      const provider = extensions.find((extension) => extension.name === 'collaborationCaret').options.provider
      const cells: any[] = []
      const visit = (parent: any): void => {
        for (const child of parent.toArray()) {
          if (child.nodeName === undefined) continue
          if (child.nodeName === 'tableCell') cells.push(child)
          visit(child)
        }
      }
      visit(document.getXmlFragment(field))
      if (cells.length !== aligns.length) throw new Error(`Expected ${aligns.length} cells, found ${cells.length}`)

      editor.destroy()
      document.transact(() => {
        cells.forEach((cell, index) => cell.setAttribute('textAlign', aligns[index]))
      })
      // The editor element is gone with the editor, so wait for the server here.
      return new Promise<void>((resolve, reject) => {
        const started = Date.now()
        const timer = setInterval(() => {
          if (provider.hasUnsyncedChanges === false) {
            clearInterval(timer)
            resolve()
          } else if (Date.now() - started > 15000) {
            clearInterval(timer)
            reject(new Error('The change has not reached the server'))
          }
        }, 100)
      })
    }, aligns)
  }
}
