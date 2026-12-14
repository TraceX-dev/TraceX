//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the PolyForm Shield License 1.0.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://polyformproject.org/licenses/shield/1.0.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { type AttrValue, MarkupMarkType, type MarkupNode, MarkupNodeType } from '@hcengineering/text-core'
import JSZip from 'jszip'
import { docxToMarkup, markupToDocx } from '..'
import { preprocessDocx } from '../preprocess'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const NS = `xmlns:w="${W}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"`
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

const r = (text: string, rPr = ''): string =>
  `<w:r>${rPr !== '' ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const p = (inner: string, pPr = ''): string => `<w:p>${pPr !== '' ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`
const fldChar = (type: string, inner = ''): string =>
  `<w:r><w:fldChar w:fldCharType="${type}">${inner}</w:fldChar></w:r>`

async function docx (body: string, parts: Record<string, string> = {}): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>'
  )
  zip.file(
    '_rels/.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>'
  )
  zip.file('word/document.xml', `${XML}<w:document ${NS}><w:body>${body}</w:body></w:document>`)
  for (const [name, xml] of Object.entries(parts)) {
    zip.file(name, xml)
  }
  return await zip.generateAsync({ type: 'nodebuffer' })
}

function text (node: MarkupNode): string {
  if (node.type === MarkupNodeType.text) {
    return node.text ?? ''
  }
  const inner = (node.content ?? []).map(text).join('')
  return node.type === MarkupNodeType.paragraph ? inner + '\n' : inner
}

function findText (node: MarkupNode, needle: string): MarkupNode | undefined {
  if (node.type === MarkupNodeType.text) {
    return (node.text ?? '').includes(needle) ? node : undefined
  }
  for (const child of node.content ?? []) {
    const found = findText(child, needle)
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

async function importText (body: string, parts: Record<string, string> = {}): Promise<string> {
  return text((await docxToMarkup(await docx(body, parts))).markup)
}

describe('docx import preprocessing', () => {
  it('keeps the cached result of simple fields', async () => {
    const body =
      p(r('Figure ') + `<w:fldSimple w:instr=" SEQ Figure \\* ARABIC ">${r('3')}</w:fldSimple>` + r(' caption')) +
      p(r('Author: ') + `<w:fldSimple w:instr=" AUTHOR ">${r('Jane')}</w:fldSimple>`) +
      p(r('Empty: ') + '<w:fldSimple w:instr=" PAGE "/>' + r('after'))
    const result = await importText(body)
    expect(result).toContain('Figure 3 caption')
    expect(result).toContain('Author: Jane')
    expect(result).toContain('Empty: after')
    expect(result).not.toContain('SEQ')
    expect(result).not.toContain('AUTHOR')
  })

  it('turns a simple HYPERLINK field into a link', async () => {
    const body = p(
      `<w:fldSimple w:instr=" HYPERLINK &quot;https://example.com/a?b=1&amp;c=2&quot; ">${r('link')}</w:fldSimple>`
    )
    const { markup } = await docxToMarkup(await docx(body))
    const link = findText(markup, 'link')?.marks?.find((mark) => mark.type === MarkupMarkType.link)
    expect(link?.attrs?.href).toBe('https://example.com/a?b=1&c=2')
  })

  it('keeps text inside bidirectional wrappers', async () => {
    const body = p(`<w:bdo w:val="ltr">${r('one')}</w:bdo>${r(' ')}<w:dir w:val="rtl">${r('two')}</w:dir>`)
    expect(await importText(body)).toContain('one two')
  })

  it('leaves out hidden text, direct or inherited from a style', async () => {
    const styles =
      `${XML}<w:styles xmlns:w="${W}">` +
      '<w:style w:type="character" w:styleId="Hidden"><w:rPr><w:vanish/></w:rPr></w:style>' +
      '<w:style w:type="character" w:styleId="HiddenChild"><w:basedOn w:val="Hidden"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="HiddenPara"><w:rPr><w:vanish/></w:rPr></w:style>' +
      '</w:styles>'
    const body =
      p(r('a ') + r('SECRET1 ', '<w:vanish/>') + r('b ') + r('SECRET2 ', '<w:rStyle w:val="HiddenChild"/>') + r('c')) +
      p(r('SECRET3 ') + r('shown', '<w:vanish w:val="0"/>'), '<w:pStyle w:val="HiddenPara"/>') +
      p(r('kept ', '<w:vanish w:val="false"/>') + r('too', '<w:b/>'))
    const { markup, warnings } = await docxToMarkup(await docx(body, { 'word/styles.xml': styles }))
    const result = text(markup)
    expect(result).toContain('a b c')
    expect(result).toContain('shown')
    expect(result).toContain('kept too')
    expect(result).not.toContain('SECRET')
    expect(warnings).toContainEqual({ code: 'hidden-text', count: 3 })
  })

  it('emits the selected entry of a legacy drop-down form field', async () => {
    const ddList = (result: string): string =>
      `<w:ffData><w:ddList>${result}<w:listEntry w:val="first"/><w:listEntry w:val="second &amp; last"/></w:ddList></w:ffData>`
    const field = (result: string): string =>
      fldChar('begin', ddList(result)) +
      '<w:r><w:instrText> FORMDROPDOWN </w:instrText></w:r>' +
      fldChar('separate') +
      fldChar('end')
    const body = p(r('A: ') + field('<w:result w:val="1"/>') + r(' B: ') + field('') + r(' end'))
    const result = await importText(body)
    expect(result).toContain('A: second & last B: first end')
  })

  it('flattens equations to a line of text', async () => {
    const mr = (s: string): string => `<m:r><m:t>${s}</m:t></m:r>`
    const math =
      '<m:oMathPara><m:oMath>' +
      mr('x=') +
      `<m:f><m:num>${mr('a+b')}</m:num><m:den>${mr('2')}</m:den></m:f>` +
      mr('+') +
      `<m:sSup><m:sSupPr><m:ctrlPr/></m:sSupPr><m:e>${mr('y')}</m:e><m:sup>${mr('2')}</m:sup></m:sSup>` +
      mr('+') +
      `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${mr('z')}</m:e></m:rad>` +
      '</m:oMath></m:oMathPara>'
    const { markup, warnings } = await docxToMarkup(await docx(p(r('Formula: ') + math + r(' end'))))
    expect(text(markup)).toContain('Formula: x=(a+b)/2+y^2+√(z) end')
    expect(warnings).toContainEqual({ code: 'formula', count: 1 })
  })

  it('reports headers, footers and comments it does not import', async () => {
    const header = `${XML}<w:hdr ${NS}>${p(r('Document reference'))}</w:hdr>`
    const emptyFooter = `${XML}<w:ftr ${NS}>${p('')}</w:ftr>`
    const comments = `${XML}<w:comments ${NS}><w:comment w:id="1">${p(r('first'))}</w:comment><w:comment w:id="2">${p(r('second'))}</w:comment></w:comments>`
    const { warnings } = await docxToMarkup(
      await docx(p(r('body')), {
        'word/header1.xml': header,
        'word/footer1.xml': emptyFooter,
        'word/comments.xml': comments
      })
    )
    expect(warnings).toContainEqual({ code: 'header-footer', count: 1 })
    expect(warnings).toContainEqual({ code: 'comments', count: 2 })
  })

  it('reports elements the converter skipped', async () => {
    const { warnings } = await docxToMarkup(await docx(p(r('a') + `<w:unknownThing>${r('b')}</w:unknownThing>`)))
    expect(warnings).toContainEqual({ code: 'unsupported', count: 1, details: ['w:unknownThing'] })
  })

  it('returns an untouched document as is, without warnings', async () => {
    const buffer = await docx(p(r('plain ') + r('text', '<w:b/>')))
    const result = await preprocessDocx(buffer)
    expect(result.buffer).toBe(buffer)
    expect(result.warnings).toEqual([])
  })

  it('returns a file it cannot read unchanged', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const buffer = Buffer.from('not a zip')
    expect((await preprocessDocx(buffer)).buffer).toBe(buffer)
    warn.mockRestore()
  })
})

describe('docx export', () => {
  it('round-trips superscript and subscript', async () => {
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [
            { type: MarkupNodeType.text, text: 'm' },
            { type: MarkupNodeType.text, text: 'SUP', marks: [{ type: MarkupMarkType.superscript }] },
            { type: MarkupNodeType.text, text: ' H' },
            { type: MarkupNodeType.text, text: 'SUB', marks: [{ type: MarkupMarkType.subscript }] }
          ]
        }
      ]
    }
    const again = (await docxToMarkup(await markupToDocx(markup))).markup
    expect(findText(again, 'SUP')?.marks?.map((mark) => mark.type)).toEqual([MarkupMarkType.superscript])
    expect(findText(again, 'SUB')?.marks?.map((mark) => mark.type)).toEqual([MarkupMarkType.subscript])
  })
})

describe('docx import: headings and numbering', () => {
  const lvl = (i: number, format: string, text: string, extra = ''): string =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${extra}<w:lvlText w:val="${text}"/></w:lvl>`
  const numbering = (abstracts: string[], nums: string[] = []): string =>
    `${XML}<w:numbering xmlns:w="${W}">` +
    abstracts.map((levels, i) => `<w:abstractNum w:abstractNumId="${i}">${levels}</w:abstractNum>`).join('') +
    abstracts.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('') +
    nums.join('') +
    '</w:numbering>'
  const li = (numId: number, level: number, value: string): string =>
    p(r(value), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`)

  function find (node: MarkupNode, type: MarkupNodeType, out: MarkupNode[] = []): MarkupNode[] {
    if (node.type === type) {
      out.push(node)
    }
    for (const child of node.content ?? []) {
      find(child, type, out)
    }
    return out
  }

  it('imports a custom style with an outline level as a heading', async () => {
    const styles =
      `${XML}<w:styles xmlns:w="${W}">` +
      '<w:style w:type="paragraph" w:styleId="Chapter"><w:name w:val="Chapitre"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="SubChapter"><w:name w:val="Sous-chapitre"/><w:basedOn w:val="Chapter"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Deep"><w:name w:val="Deep"/><w:pPr><w:outlineLvl w:val="8"/></w:pPr></w:style>' +
      '</w:styles>'
    const body =
      p(r('one'), '<w:pStyle w:val="Chapter"/>') +
      p(r('two'), '<w:pStyle w:val="SubChapter"/>') +
      p(r('three'), '<w:pStyle w:val="Deep"/>')
    const { markup } = await docxToMarkup(await docx(body, { 'word/styles.xml': styles }))
    expect(find(markup, MarkupNodeType.heading).map((h) => [text(h), h.attrs?.level])).toEqual([
      ['one', 2],
      ['two', 2]
    ])
  })

  it('keeps the start and the format of a simple numbered list', async () => {
    const parts = { 'word/numbering.xml': numbering([lvl(0, 'decimal', '%1.'), lvl(0, 'lowerLetter', '%1)')]) }
    const override =
      '<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/></w:lvlOverride></w:num>'
    parts['word/numbering.xml'] = numbering([lvl(0, 'decimal', '%1.'), lvl(0, 'lowerLetter', '%1)')], [override])
    const body =
      li(1, 0, 'a') +
      li(1, 0, 'b') +
      p(r('break')) +
      li(1, 0, 'c') +
      p(r('break')) +
      li(2, 0, 'x') +
      p(r('break')) +
      li(3, 0, 'y')
    const { markup } = await docxToMarkup(await docx(body, parts))
    const lists = find(markup, MarkupNodeType.ordered_list)
    // The second list of the same definition continues at 3, as in Word.
    expect(lists.map((list) => [text(list).trim(), list.attrs?.start, list.attrs?.type])).toEqual([
      ['a\nb', 1, undefined],
      ['c', 3, undefined],
      ['x', 1, 'a'],
      ['y', 7, undefined]
    ])
    expect(text(markup)).not.toContain('TXNUM')
  })

  it('writes numbers TraceX cannot reproduce as text', async () => {
    const legal = lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%1.%2.') + lvl(2, 'decimal', '%1.%2.%3.')
    const parts = { 'word/numbering.xml': numbering([legal, lvl(0, 'upperRoman', 'Annex %1:')]) }
    const body =
      li(1, 0, 'first') +
      li(1, 1, 'sub') +
      li(1, 2, 'deep') +
      li(1, 1, 'sub2') +
      li(1, 0, 'second') +
      li(1, 1, 'again') +
      li(2, 0, 'annex') +
      li(2, 0, 'annex')
    const { markup } = await docxToMarkup(await docx(body, parts))
    expect(text(markup).trim().split('\n')).toEqual([
      '1. first',
      '1.1. sub',
      '1.1.1. deep',
      '1.2. sub2',
      '2. second',
      '2.1. again',
      'Annex I: annex',
      'Annex II: annex'
    ])
    expect(find(markup, MarkupNodeType.ordered_list)).toEqual([])
  })

  it('writes custom heading numbers as text and leaves decimal outlines to a document that numbers them', async () => {
    const styles =
      `${XML}<w:styles xmlns:w="${W}">` +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:outlineLvl w:val="0"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:outlineLvl w:val="1"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>' +
      '</w:styles>'
    const outline =
      lvl(0, 'decimal', '%1.', '<w:pStyle w:val="Heading1"/>') +
      lvl(1, 'decimal', '%1.%2.', '<w:pStyle w:val="Heading2"/>')
    const parts = {
      'word/styles.xml': styles,
      'word/numbering.xml': numbering([outline, lvl(0, 'decimal', 'Article %1')])
    }
    const body =
      p(r('Scope'), '<w:pStyle w:val="Heading1"/>') +
      p(r('Details'), '<w:pStyle w:val="Heading2"/>') +
      p(r('Rules'), '<w:pStyle w:val="Heading3"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>') +
      p(r('More rules'), '<w:pStyle w:val="Heading3"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>')
    const headings = async (numberedHeadingLevels?: number): Promise<[string[], unknown[]]> => {
      const { markup, warnings } = await docxToMarkup(await docx(body, parts), { numberedHeadingLevels })
      return [find(markup, MarkupNodeType.heading).map((h) => text(h)), warnings]
    }

    // The target numbers headings 1 to 3 itself: their decimal numbers are left to it.
    expect(await headings(3)).toEqual([
      ['Scope', 'Details', 'Article 1 Rules', 'Article 2 More rules'],
      [{ code: 'heading-numbers', count: 2 }]
    ])
    // It numbers level 1 only: the level-2 number is written as text.
    expect(await headings(1)).toEqual([
      ['Scope', '1.1. Details', 'Article 1 Rules', 'Article 2 More rules'],
      [{ code: 'heading-numbers', count: 1 }]
    ])
    // By default the target numbers nothing: every heading number is written as text.
    expect(await headings()).toEqual([['1. Scope', '1.1. Details', 'Article 1 Rules', 'Article 2 More rules'], []])
  })

  it('does not number paragraphs or rows removed with tracked changes', async () => {
    const legal = lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%1.%2.')
    const parts = { 'word/numbering.xml': numbering([legal, lvl(0, 'decimal', '%1.')]) }
    const rev = 'w:id="9" w:author="a" w:date="2026-01-01T00:00:00Z"'
    const removed = (numId: number, level: number, change: 'del' | 'moveFrom'): string =>
      p(
        change === 'del'
          ? `<w:del ${rev}><w:r><w:delText>gone</w:delText></w:r></w:del>`
          : `<w:moveFrom ${rev}>${r('gone')}</w:moveFrom>`,
        `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr><w:rPr><w:${change} ${rev}/></w:rPr>`
      )
    const deletedRow =
      `<w:tbl><w:tr><w:trPr><w:del ${rev}/></w:trPr><w:tc>${li(2, 0, 'in a deleted row')}</w:tc></w:tr>` +
      `<w:tr><w:tc>${p(r('cell'))}</w:tc></w:tr></w:tbl>`
    const body =
      li(1, 0, 'one') +
      li(1, 1, 'first sub') +
      removed(1, 1, 'del') +
      removed(1, 1, 'moveFrom') +
      li(1, 1, 'next sub') +
      li(2, 0, 'a') +
      removed(2, 0, 'del') +
      deletedRow +
      li(2, 0, 'b') +
      p(r('break')) +
      li(2, 0, 'c')
    const { markup } = await docxToMarkup(await docx(body, parts))
    const result = text(markup)
    expect(result).toContain('1. one\n1.1. first sub\n1.2. next sub\n')
    expect(result).not.toContain('1.3.')
    expect(result).not.toContain('gone')
    // The table splits the list: "a" is 1, "b" after it is 2 and "c" after the break is 3. Neither
    // the removed paragraph nor the numbered paragraph of the deleted row counts.
    expect(find(markup, MarkupNodeType.ordered_list).map((list) => list.attrs?.start)).toEqual([1, 2, 3])
  })

  it('round-trips the start and the format of a list through the export', async () => {
    const item = (value: string): MarkupNode => ({
      type: MarkupNodeType.list_item,
      content: [{ type: MarkupNodeType.paragraph, content: [{ type: MarkupNodeType.text, text: value }] }]
    })
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        { type: MarkupNodeType.ordered_list, attrs: { start: 4 }, content: [item('four'), item('five')] },
        { type: MarkupNodeType.paragraph, content: [{ type: MarkupNodeType.text, text: 'break' }] },
        { type: MarkupNodeType.ordered_list, attrs: { type: 'I' }, content: [item('roman')] }
      ]
    }
    const again = (await docxToMarkup(await markupToDocx(markup))).markup
    expect(find(again, MarkupNodeType.ordered_list).map((list) => [list.attrs?.start, list.attrs?.type])).toEqual([
      [4, undefined],
      [1, 'I']
    ])
  })
})

describe('docx import: completeness check', () => {
  it('reports text the converter dropped', async () => {
    const lost = 'This sentence sits in an element the converter does not know and is much longer than an excerpt.'
    const body =
      p(r('kept ') + `<w:unknownThing>${r(lost)}</w:unknownThing>` + r(' also kept')) + p(r('second paragraph'))
    const { warnings } = await docxToMarkup(await docx(body))
    expect(warnings[0]).toEqual({ code: 'missing-text', count: 1, details: [`${lost.slice(0, 60)}…`] })
  })

  it('finds nothing missing in content the converter moves or rewrites', async () => {
    const footnotes = `${XML}<w:footnotes ${NS}><w:footnote w:id="1">${p('<w:r><w:footnoteRef/></w:r>' + r(' note &amp; body'))}</w:footnote></w:footnotes>`
    const rels =
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>' +
      '</Relationships>'
    const body =
      p(
        r('spl') +
          '<w:proofErr w:type="spellStart"/>' +
          r('it wo') +
          r('rd') +
          '<w:r><w:footnoteReference w:id="1"/></w:r>' +
          r(' after the note')
      ) +
      p(
        r('x ') +
          '<w:r><w:sym w:font="Symbol" w:char="F0B3"/></w:r>' +
          r(' 5') +
          '<w:r><w:tab/></w:r>' +
          r('tabbed') +
          '<w:r><w:br/></w:r>' +
          r('broken')
      ) +
      p(r('a') + '<w:r><w:noBreakHyphen/></w:r>' + r('b ') + `<w:ins w:id="1" w:author="a">${r('inserted')}</w:ins>`) +
      p(
        `<w:del w:id="2" w:author="a"><w:r><w:delText>deleted</w:delText></w:r></w:del><w:moveFrom w:id="3" w:author="a">${r('moved away')}</w:moveFrom>`
      ) +
      `<w:tbl><w:tr><w:tc>${p(r('cell one'))}</w:tc><w:tc>${p(r('cell two'))}</w:tc></w:tr></w:tbl>` +
      p(r('hidden', '<w:vanish/>') + r('shown'))
    const { markup, warnings } = await docxToMarkup(
      await docx(body, { 'word/footnotes.xml': footnotes, 'word/_rels/document.xml.rels': rels })
    )
    expect(text(markup)).toContain('note & body')
    expect(warnings.map((warning) => warning.code)).toEqual(['hidden-text'])
  })

  it('says so when the file cannot be read independently', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await preprocessDocx(Buffer.from('not a zip'))
    expect(result.expectedText).toBeUndefined()
    warn.mockRestore()
  })
})

describe('docx import: formatting', () => {
  const blocks = (markup: MarkupNode): Array<[string, unknown]> =>
    (markup.content ?? []).map((block) => [text(block).trim(), block.attrs?.textAlign ?? undefined])

  it('keeps paragraph alignment, direct or from the style', async () => {
    const styles =
      `${XML}<w:styles xmlns:w="${W}">` +
      '<w:style w:type="paragraph" w:styleId="Centered"><w:name w:val="Centered"/><w:pPr><w:jc w:val="center"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:jc w:val="right"/><w:outlineLvl w:val="0"/></w:pPr></w:style>' +
      '</w:styles>'
    const body =
      p(r('plain')) +
      p(r('centre'), '<w:jc w:val="center"/>') +
      p(r('justified'), '<w:jc w:val="both"/>') +
      p(r('by style'), '<w:pStyle w:val="Centered"/>') +
      p(r('left again'), '<w:pStyle w:val="Centered"/><w:jc w:val="left"/>') +
      p(r('title'), '<w:pStyle w:val="Heading1"/>') +
      p('', '<w:jc w:val="center"/>') +
      p(r('last'))
    const { markup, warnings } = await docxToMarkup(await docx(body, { 'word/styles.xml': styles }))
    expect(blocks(markup)).toEqual([
      ['plain', undefined],
      ['centre', 'center'],
      // The editor has no justified alignment.
      ['justified', undefined],
      ['by style', 'center'],
      ['left again', undefined],
      ['title', 'right'],
      ['last', undefined]
    ])
    expect(warnings).toEqual([])
  })

  it('reads a double strikethrough written with a closing tag', async () => {
    // A malformed rewrite here would make the whole preprocessing fall back: the hidden text
    // would come back and the completeness check would not run.
    const body = p(r('double', '<w:dstrike w:val="1"></w:dstrike>') + r(' ') + r('hidden', '<w:vanish/>'))
    const { markup, warnings } = await docxToMarkup(await docx(body))
    expect(findText(markup, 'double')?.marks?.map((mark) => mark.type)).toEqual([MarkupMarkType.strike])
    expect(text(markup)).not.toContain('hidden')
    expect(warnings).toEqual([{ code: 'hidden-text', count: 1 }])
  })

  it('keeps underline and double strikethrough', async () => {
    const { markup } = await docxToMarkup(
      await docx(p(r('under', '<w:u w:val="single"/>') + r(' ') + r('double', '<w:dstrike/>')))
    )
    expect(findText(markup, 'under')?.marks?.map((mark) => mark.type)).toEqual([MarkupMarkType.underline])
    expect(findText(markup, 'double')?.marks?.map((mark) => mark.type)).toEqual([MarkupMarkType.strike])
  })

  it('shows all-caps text in capitals, as Word does', async () => {
    const styles = `${XML}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Shout"><w:name w:val="Shout"/><w:rPr><w:caps/></w:rPr></w:style></w:styles>`
    const body =
      p(r('direct &amp; caps', '<w:caps/>') + r(' untouched')) +
      p(r('by style ') + r('but not this', '<w:caps w:val="0"/>'), '<w:pStyle w:val="Shout"/>')
    const result = await importText(body, { 'word/styles.xml': styles })
    expect(result).toContain('DIRECT & CAPS untouched')
    expect(result).toContain('BY STYLE but not this')
  })

  it('round-trips alignment through the export', async () => {
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          attrs: { textAlign: 'center' },
          content: [{ type: MarkupNodeType.text, text: 'c' }]
        },
        {
          type: MarkupNodeType.heading,
          attrs: { level: 1, textAlign: 'right' },
          content: [{ type: MarkupNodeType.text, text: 'r' }]
        },
        { type: MarkupNodeType.paragraph, content: [{ type: MarkupNodeType.text, text: 'l' }] }
      ]
    }
    const again = (await docxToMarkup(await markupToDocx(markup))).markup
    expect(blocks(again)).toEqual([
      ['c', 'center'],
      ['r', 'right'],
      ['l', undefined]
    ])
  })
})

describe('docx import and export: tables and images', () => {
  function cells (node: MarkupNode, out: MarkupNode[] = []): MarkupNode[] {
    if (node.type === MarkupNodeType.table_cell || node.type === MarkupNodeType.table_header) {
      out.push(node)
    }
    for (const child of node.content ?? []) {
      cells(child, out)
    }
    return out
  }
  const tc = (inner: string, tcPr = ''): string => `<w:tc><w:tcPr>${tcPr}</w:tcPr>${inner}</w:tc>`

  it('keeps column widths, from the grid or from the cell', async () => {
    const body =
      '<w:tbl><w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="3000"/><w:gridCol w:w="4500"/></w:tblGrid>' +
      `<w:tr>${tc(p(r('wide')), '<w:gridSpan w:val="2"/>')}${tc(p('') + p(r('c')))}</w:tr>` +
      `<w:tr>${tc(p(r('a')))}${tc(p(r('b')))}${tc(p(''))}</w:tr>` +
      '</w:tbl>' +
      p(r('between')) +
      `<w:tbl><w:tr>${tc(p(r('no grid')), '<w:tcW w:w="2250" w:type="dxa"/>')}${tc(p(r('auto')), '<w:tcW w:w="0" w:type="auto"/>')}</w:tr></w:tbl>`
    const { markup, warnings } = await docxToMarkup(await docx(body))
    expect(cells(markup).map((cell) => [text(cell).trim(), cell.attrs?.colwidth])).toEqual([
      ['wide', [100, 200]],
      ['c', [300]],
      ['a', [100]],
      ['b', [200]],
      ['', [300]],
      ['no grid', [150]],
      ['auto', undefined]
    ])
    expect(text(markup)).not.toContain('TX')
    expect(warnings).toEqual([])
  })

  it('round-trips column widths and the header row through the export', async () => {
    const cell = (type: MarkupNodeType, value: string, colwidth: number[]): MarkupNode => ({
      type,
      attrs: { colwidth: colwidth as unknown as AttrValue },
      content: [{ type: MarkupNodeType.paragraph, content: [{ type: MarkupNodeType.text, text: value }] }]
    })
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.table,
          content: [
            {
              type: MarkupNodeType.table_row,
              content: [cell(MarkupNodeType.table_header, 'h1', [120]), cell(MarkupNodeType.table_header, 'h2', [360])]
            },
            {
              type: MarkupNodeType.table_row,
              content: [cell(MarkupNodeType.table_cell, 'a', [120]), cell(MarkupNodeType.table_cell, 'b', [360])]
            }
          ]
        }
      ]
    }
    const again = (await docxToMarkup(await markupToDocx(markup))).markup
    expect(cells(again).map((c) => [c.type, text(c).trim(), c.attrs?.colwidth])).toEqual([
      [MarkupNodeType.table_header, 'h1', [120]],
      [MarkupNodeType.table_header, 'h2', [360]],
      [MarkupNodeType.table_cell, 'a', [120]],
      [MarkupNodeType.table_cell, 'b', [360]]
    ])
  })

  it('exports the alternative text of an image', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64'
    )
    const markup: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [{ type: MarkupNodeType.image, attrs: { 'file-id': 'img', alt: 'A red square' } }]
        }
      ]
    }
    const buffer = await markupToDocx(markup, { images: new Map([['img', new Uint8Array(png)]]) })
    const again = (await docxToMarkup(buffer)).markup
    const images: MarkupNode[] = []
    const collect = (node: MarkupNode): void => {
      if (node.type === MarkupNodeType.image) {
        images.push(node)
      }
      node.content?.forEach(collect)
    }
    collect(again)
    expect(images.map((image) => image.attrs?.alt)).toEqual(['A red square'])
  })
})
