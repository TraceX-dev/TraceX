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

import { prosemirrorToYXmlFragment, yDocToProsemirrorJSON } from 'y-prosemirror'
import { Doc as YDoc, XmlElement as YXmlElement, XmlText as YXmlText, type XmlFragment as YXmlFragment } from 'yjs'
import { type AttrFix, getDefaultSchema, jsonToPmNode, type MarkupNode, sanitizeMarkupJSON } from '@hcengineering/text'
import { jsonToYDoc, yDocToMarkup } from '../ydoc'
import { SANITIZE_ORIGIN, sanitizeYFragment } from '../sanitize'

const FIELD = 'content'

const to = (fix: AttrFix): unknown => (fix.resolved ? fix.to : undefined)

function cell (textAlign: string | undefined, text = 'cell'): any {
  return {
    type: 'tableCell',
    attrs: textAlign === undefined ? { colspan: 1, rowspan: 1 } : { colspan: 1, rowspan: 1, textAlign },
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
  }
}

function table (...cells: any[]): any {
  return { type: 'table', content: [{ type: 'tableRow', content: cells }] }
}

// jsonToYDoc stores attributes as given, exactly like documents saved before validation existed.
function ydocOf (...content: any[]): YDoc {
  return jsonToYDoc({ type: 'doc', content } as any, FIELD)
}

function cellAligns (ydoc: YDoc): unknown[] {
  const result: unknown[] = []
  const walk = (el: YXmlFragment | YXmlElement): void => {
    for (const child of el.toArray()) {
      if (child instanceof YXmlElement) {
        if (child.nodeName === 'tableCell') result.push(child.getAttribute('textAlign'))
        walk(child)
      }
    }
  }
  walk(ydoc.getXmlFragment(FIELD))
  return result
}

function toPm (ydoc: YDoc): ReturnType<typeof jsonToPmNode> {
  // Strict parse without the repair fallback of jsonToPmNode.
  return getDefaultSchema().nodeFromJSON(JSON.parse(yDocToMarkup(ydoc, FIELD)) as MarkupNode)
}

describe('sanitizeYFragment', () => {
  it('does nothing for a valid document', () => {
    const ydoc = ydocOf(
      { type: 'paragraph', content: [{ type: 'text', text: 'ok' }] },
      table(cell('justify'), cell(undefined))
    )
    const updates: unknown[] = []
    ydoc.on('update', (update: Uint8Array) => updates.push(update))

    expect(sanitizeYFragment(ydoc.getXmlFragment(FIELD))).toEqual([])
    expect(updates).toEqual([])
  })

  it('repairs table cell alignments the schema rejects', () => {
    const ydoc = ydocOf(table(cell('start'), cell('end'), cell('bogus'), cell('justify'), cell('Center')))
    expect(() => toPm(ydoc)).toThrow(RangeError)

    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))

    expect(fixes.map((fix) => [fix.path, fix.from, to(fix)])).toEqual([
      ['table[0]/tableRow[0]/tableCell[0]', 'start', null],
      ['table[0]/tableRow[0]/tableCell[1]', 'end', 'right'],
      ['table[0]/tableRow[0]/tableCell[2]', 'bogus', null],
      ['table[0]/tableRow[0]/tableCell[4]', 'Center', 'center']
    ])
    expect(cellAligns(ydoc)).toEqual([undefined, 'right', undefined, 'justify', 'center'])
    expect(() => {
      toPm(ydoc).check()
    }).not.toThrow()
  })

  it('repairs image attributes and keeps the image', () => {
    const ydoc = ydocOf({ type: 'image', attrs: { src: 'https://example.com/a.png', align: '', display: 'flex' } })
    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))

    expect(fixes.map((fix) => [fix.attr, fix.from, to(fix)])).toEqual([
      ['align', '', null],
      ['display', 'flex', null]
    ])
    const image = ydoc.getXmlFragment(FIELD).get(0) as YXmlElement
    expect(image.getAttributes()).toEqual({ src: 'https://example.com/a.png' })
  })

  it('reports type mismatches without changing the document', () => {
    const ydoc = ydocOf({
      type: 'todoList',
      content: [{ type: 'todoItem', attrs: { checked: 'true', todoid: 7 }, content: [{ type: 'paragraph' }] }]
    })
    const updates: unknown[] = []
    ydoc.on('update', (update: Uint8Array) => updates.push(update))

    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))

    expect(fixes).toMatchObject([
      { type: 'todoItem', attr: 'checked', from: 'true', resolved: false },
      { type: 'todoItem', attr: 'todoid', from: 7, resolved: false }
    ])
    expect(updates).toEqual([])
  })

  it('repairs mark attributes in text', () => {
    const ydoc = ydocOf({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'plain ' },
        { type: 'text', text: 'noted', marks: [{ type: 'note', attrs: { kind: 'weird', title: 'T' } }] },
        { type: 'text', text: ' tail', marks: [{ type: 'bold' }] }
      ]
    })
    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))

    expect(fixes).toMatchObject([{ type: 'note', mark: true, attr: 'kind', from: 'weird', to: 'neutral' }])
    const paragraph = ydoc.getXmlFragment(FIELD).get(0) as YXmlElement
    expect((paragraph.toArray() as YXmlText[]).flatMap((text) => text.toDelta())).toEqual([
      { insert: 'plain ' },
      { insert: 'noted', attributes: { note: { kind: 'neutral', title: 'T' } } },
      { insert: ' tail', attributes: { bold: {} } }
    ])
    expect(() => {
      toPm(ydoc).check()
    }).not.toThrow()
  })

  it('repairs the right range when one text holds several formatted runs', () => {
    const ydoc = new YDoc()
    const paragraph = new YXmlElement('paragraph')
    ydoc.getXmlFragment(FIELD).push([paragraph])
    const text = new YXmlText()
    paragraph.push([text])
    text.insert(0, 'aa ')
    text.insert(3, 'bad', { note: { kind: 'weird', title: null } })
    text.insert(6, ' ok', {
      'note--a1b2c3d4': { kind: 'warning', title: null },
      'note--e5f6a7b8': { kind: 'nope', title: null }
    })

    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))

    expect(fixes.map((fix) => [fix.type, fix.from, to(fix)])).toEqual([
      ['note', 'weird', 'neutral'],
      ['note', 'nope', 'neutral']
    ])
    expect(text.toDelta()).toEqual([
      { insert: 'aa ' },
      { insert: 'bad', attributes: { note: { kind: 'neutral', title: null } } },
      {
        insert: ' ok',
        attributes: {
          'note--a1b2c3d4': { kind: 'warning', title: null },
          'note--e5f6a7b8': { kind: 'neutral', title: null }
        }
      }
    ])
  })

  it('repairs nested content at every level', () => {
    const inner = table(cell('start', 'inner'))
    const outer = table({ type: 'tableCell', attrs: { textAlign: 'end' }, content: [inner] })
    const ydoc = ydocOf(
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
      outer
    )

    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD))
    expect(fixes.map((fix) => fix.path)).toEqual([
      'table[1]/tableRow[0]/tableCell[0]',
      'table[1]/tableRow[0]/tableCell[0]/table[0]/tableRow[0]/tableCell[0]'
    ])
    expect(() => {
      toPm(ydoc).check()
    }).not.toThrow()
  })

  it('keeps every text node of the document', () => {
    const ydoc = ydocOf(
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
      table(cell('start', 'A'), cell('justify', 'B')),
      { type: 'paragraph', content: [{ type: 'text', text: 'Tail' }] }
    )
    sanitizeYFragment(ydoc.getXmlFragment(FIELD))
    expect(toPm(ydoc).textContent).toBe('TitleABTail')
  })

  it('leaves unknown node types and attributes alone', () => {
    const ydoc = ydocOf(
      { type: 'clientOnlyNode', attrs: { textAlign: 'bogus' } },
      table({ ...cell('left'), attrs: { textAlign: 'left', extra: 'x' } })
    )
    expect(sanitizeYFragment(ydoc.getXmlFragment(FIELD))).toEqual([])
  })

  it('only reports in dry-run mode', () => {
    const ydoc = ydocOf(table(cell('start')))
    const fixes = sanitizeYFragment(ydoc.getXmlFragment(FIELD), { dryRun: true })
    expect(fixes).toHaveLength(1)
    expect(cellAligns(ydoc)).toEqual(['start'])
  })

  it('is idempotent', () => {
    const ydoc = ydocOf(table(cell('start'), cell('end')))
    expect(sanitizeYFragment(ydoc.getXmlFragment(FIELD))).toHaveLength(2)
    expect(sanitizeYFragment(ydoc.getXmlFragment(FIELD))).toEqual([])
  })

  it('applies all changes in one transaction with its own origin', () => {
    const ydoc = ydocOf(table(cell('start'), cell('end')))
    const origins: unknown[] = []
    ydoc.on('afterTransaction', (tr) => origins.push(tr.origin))

    sanitizeYFragment(ydoc.getXmlFragment(FIELD))
    expect(origins).toEqual([SANITIZE_ORIGIN])
  })

  it('reaches other replicas as a regular update', () => {
    const ydoc = ydocOf(table(cell('start'), cell('end')))
    const replica = new YDoc()
    const { applyUpdate, encodeStateAsUpdate } = jest.requireActual('yjs')
    applyUpdate(replica, encodeStateAsUpdate(ydoc))
    ydoc.on('update', (update: Uint8Array) => applyUpdate(replica, update))

    sanitizeYFragment(ydoc.getXmlFragment(FIELD))
    expect(cellAligns(replica)).toEqual([undefined, 'right'])
  })

  it('reports the same paths as sanitizeMarkupJSON', () => {
    const json: any = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'plain ' },
            { type: 'emoji', attrs: { emoji: 'x', kind: 'sticker' } },
            { type: 'text', text: 'noted', marks: [{ type: 'note', attrs: { kind: 'weird', title: null } }] },
            { type: 'image', attrs: { src: 'https://example.com/a.png', align: '' } }
          ]
        },
        table(cell('start'), cell('end'))
      ]
    }
    const expected = sanitizeMarkupJSON(json, getDefaultSchema()).fixes.map((fix) => [fix.path, fix.type, fix.attr])

    const fixes = sanitizeYFragment(jsonToYDoc(json, FIELD).getXmlFragment(FIELD), { dryRun: true })

    expect(expected).toHaveLength(5)
    expect(fixes.map((fix) => [fix.path, fix.type, fix.attr])).toEqual(expected)
  })

  it('does not read attributes of node types without validators', () => {
    const ydoc = ydocOf(table(cell('start')))
    const read = jest.spyOn(YXmlElement.prototype, 'getAttributes')
    try {
      sanitizeYFragment(ydoc.getXmlFragment(FIELD), { dryRun: true })
      const types = read.mock.contexts.map((element) => (element as YXmlElement).nodeName)
      expect(types).toContain('tableCell')
      expect(types).not.toContain('tableRow')
    } finally {
      read.mockRestore()
    }
  })

  it('repairs a document written by the editor binding and keeps it loadable', () => {
    const schema = getDefaultSchema()
    const note = (kind: string): any => ({ type: 'note', attrs: { kind, title: 'T' } })
    const node = schema.nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'before ' },
            { type: 'text', text: 'first', marks: [note('warning')] },
            { type: 'text', text: ' between ' },
            { type: 'text', text: 'second', marks: [{ type: 'bold' }, note('positive')] }
          ]
        },
        table(cell('justify', 'A'), cell('left', 'B'))
      ]
    })
    const ydoc = new YDoc()
    const fragment = ydoc.getXmlFragment(FIELD)
    prosemirrorToYXmlFragment(node, fragment)

    // The editor cannot produce invalid values any more, so break what it has written.
    const text = (fragment.get(0) as YXmlElement).get(0) as YXmlText
    let offset = 0
    for (const op of text.toDelta() as Array<{ insert: string, attributes?: Record<string, any> }>) {
      for (const [key, value] of Object.entries(op.attributes ?? {})) {
        if (key.startsWith('note')) text.format(offset, op.insert.length, { [key]: { ...value, kind: 'weird' } })
      }
      offset += op.insert.length
    }
    const row = (fragment.get(1) as YXmlElement).get(0) as YXmlElement
    ;(row.get(1) as YXmlElement).setAttribute('textAlign', 'start')
    expect(() => schema.nodeFromJSON(yDocToProsemirrorJSON(ydoc, FIELD))).toThrow(RangeError)

    const fixes = sanitizeYFragment(fragment)

    expect(fixes.map((fix) => [fix.path, fix.type, fix.from, to(fix)])).toEqual([
      ['paragraph[0]/text[1]', 'note', 'weird', 'neutral'],
      ['paragraph[0]/text[3]', 'note', 'weird', 'neutral'],
      ['table[1]/tableRow[0]/tableCell[1]', 'tableCell', 'start', null]
    ])
    const repaired = schema.nodeFromJSON(yDocToProsemirrorJSON(ydoc, FIELD))
    repaired.check()
    expect(repaired.textContent).toBe(node.textContent)
    const marks: string[][] = []
    repaired.descendants((child) => {
      if (child.isText) marks.push(child.marks.map((mark) => `${mark.type.name}:${String(mark.attrs.kind ?? '')}`))
    })
    expect(marks.slice(0, 4)).toEqual([[], ['note:neutral'], [], ['bold:', 'note:neutral']])
  })
})
