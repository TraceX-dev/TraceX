/**
 * @jest-environment jsdom
 */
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
// See the License for the specific language governing permissions and
// limitations under the License.
//

// Pasting HTML whose attribute values the schema does not accept (e.g. `text-align: start` on a
// table cell) used to throw a RangeError from the attribute validators and silently drop the whole
// paste. These tests run the real editor schema over clipboard HTML shaped like what Word, Google
// Docs and browsers put on the clipboard.

import { ServerKit } from '@hcengineering/text'
import { Editor } from '@tiptap/core'

// The package index pulls in ESM-only HTML helpers that this jest setup cannot load; the kit is enough.
jest.mock('@hcengineering/text', () =>
  jest.requireActual('../../../../../../../foundations/core/packages/text/src/kits/server-kit')
)

let editor: Editor

beforeEach(() => {
  editor = new Editor({ element: document.createElement('div'), extensions: [ServerKit] })
})

afterEach(() => {
  editor.destroy()
})

function paste (html: string): void {
  editor.commands.focus('end')
  // jsdom has no ClipboardEvent, which pasteHTML would otherwise construct itself.
  const handled = editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent)
  expect(handled).toBe(true)
}

function collect (type: string, attr: string): unknown[] {
  const values: unknown[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) values.push(node.attrs[attr])
  })
  return values
}

function text (): string {
  return editor.state.doc.textContent
}

// Word puts the alignment on the cell and on the paragraphs inside it.
const WORD_TABLE = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<body>
<!--StartFragment-->
<table class="MsoTableGrid" border="1" cellspacing="0" cellpadding="0" style="border-collapse:collapse">
  <tr>
    <td width="300" valign="top" style="width:225pt;text-align:justify">
      <p class="MsoNormal" style="text-align:justify">Word justified cell</p>
    </td>
    <td width="300" valign="top" style="width:225pt;text-align:center">
      <p class="MsoNormal" align="center" style="text-align:center">Word centered cell</p>
    </td>
  </tr>
</table>
<!--EndFragment-->
</body>
</html>`

// Google Docs and browsers emit logical and vendor-prefixed values.
const GDOCS_TABLE = `
<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1">
<div dir="ltr" style="margin-left:0pt;" align="left">
<table style="border:none;border-collapse:collapse;">
  <tbody>
    <tr>
      <td style="text-align:start;padding:5pt"><p dir="ltr" style="line-height:1.38;text-align: left;"><span>GDocs start</span></p></td>
      <td style="text-align:end;padding:5pt"><p dir="ltr"><span>GDocs end</span></p></td>
      <td style="text-align:-webkit-center;padding:5pt"><p dir="ltr"><span>Webkit center</span></p></td>
      <td style="text-align:inherit;padding:5pt"><p dir="ltr"><span>Inherit</span></p></td>
    </tr>
  </tbody>
</table>
</div></b>`

describe('pasting content with attribute values the schema does not accept', () => {
  it('keeps a Word table with justified cells', () => {
    paste(WORD_TABLE)

    expect(text()).toContain('Word justified cell')
    expect(text()).toContain('Word centered cell')
    expect(collect('tableCell', 'textAlign')).toEqual(['justify', 'center'])
    expect(() => {
      editor.state.doc.check()
    }).not.toThrow()
  })

  it('keeps a Google Docs table and maps logical and prefixed alignments', () => {
    paste(GDOCS_TABLE)

    for (const label of ['GDocs start', 'GDocs end', 'Webkit center', 'Inherit']) {
      expect(text()).toContain(label)
    }
    expect(collect('tableCell', 'textAlign')).toEqual([null, 'right', 'center', null])
    expect(() => {
      editor.state.doc.check()
    }).not.toThrow()
  })

  it('renders a justified cell back to HTML', () => {
    paste('<table><tr><td style="text-align: justify"><p>cell</p></td></tr></table>')

    expect(editor.getHTML()).toContain('data-text-align="justify"')
    expect(editor.getHTML()).toContain('text-align: justify')
  })

  it('keeps images with an empty or unknown alignment', () => {
    paste(
      '<p>before</p>' +
        '<img src="https://example.com/a.png" data-type="image" data-align="">' +
        '<img src="https://example.com/b.png" data-type="image" data-align="justify" data-display="flex">' +
        '<img src="https://example.com/c.png" data-type="image" data-align="right" data-display="inline">'
    )

    expect(text()).toContain('before')
    expect(collect('image', 'src')).toEqual([
      'https://example.com/a.png',
      'https://example.com/b.png',
      'https://example.com/c.png'
    ])
    expect(collect('image', 'align')).toEqual([null, null, 'right'])
    expect(collect('image', 'display')).toEqual([null, null, 'inline'])
  })

  it('keeps a note with an unknown kind as a neutral note', () => {
    paste('<p><span data-mark="note" data-kind="weird">noted text</span></p>')

    expect(text()).toContain('noted text')
    const kinds: unknown[] = []
    editor.state.doc.descendants((node) => {
      node.marks.filter((mark) => mark.type.name === 'note').forEach((mark) => kinds.push(mark.attrs.kind))
    })
    expect(kinds).toEqual(['neutral'])
  })

  it('pastes mixed content in full when one element has a bad attribute', () => {
    paste(
      '<h2>Heading</h2>' +
        '<p style="text-align: justify">Justified paragraph</p>' +
        '<table><tr><td style="text-align: start"><p>Cell</p></td></tr></table>' +
        '<img src="https://example.com/a.png" data-type="image" data-align="">' +
        '<p>Tail</p>'
    )

    for (const label of ['Heading', 'Justified paragraph', 'Cell', 'Tail']) {
      expect(text()).toContain(label)
    }
    expect(collect('image', 'src')).toEqual(['https://example.com/a.png'])
    expect(() => {
      editor.state.doc.check()
    }).not.toThrow()
  })
})

describe('setCellTextAlign', () => {
  it('sets justify on the selected cell', () => {
    editor.commands.setContent('<table><tr><td><p>cell</p></td></tr></table>')
    editor.commands.setTextSelection(4)

    expect(editor.commands.setCellTextAlign('justify')).toBe(true)
    expect(collect('tableCell', 'textAlign')).toEqual(['justify'])
  })
})
