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

// Test data, not product code: a DOCX import corpus of 52 self-describing tests
// (DOCX-01 .. DOCX-52), used by `corpus.test.ts`.
//
// Every test puts unique ASCII sentinels (ZQnnX) into one Word construct, written as raw
// OOXML so that constructs no generator library exposes (tracked changes, hidden text,
// fields, text boxes, form fields, ...) are covered. Each test declares what must survive
// an import:
//   keep      - sentinels that must be present exactly once          (Critical)
//   drop      - strings that must NOT appear (deleted / hidden text) (Critical)
//   checks    - content   : a value or separator is altered          (Critical)
//               structure : numbering, links, pagination, notes      (Major)
//               form      : formatting only                          (Minor)

import { type MarkupMark, type MarkupNode } from '@hcengineering/text-core'
import JSZip from 'jszip'
import { deflateSync } from 'zlib'

/** What a check can see of an imported document; built by `analyse` in `evaluate.ts`. */
export interface CorpusContext {
  /** Plain text of the whole document. */
  text: string
  /** The whole markup as JSON. */
  fullJson: string
  /** Whether the section of the test (the blocks after its heading) was found. */
  sectionFound: boolean
  /** Plain text of the section. */
  sec: string
  /** The section's blocks as JSON. */
  secJson: string
  has: (text: string) => boolean
  /** Nodes of a type in the section. */
  secNodes: (type: string) => MarkupNode[]
  /** Mark of a type on the first text node holding the token. */
  mark: (token: string, type: string) => MarkupMark | undefined
  /** Ancestors of the first text node holding the token, outermost first. */
  anc: (token: string) => MarkupNode[]
  ancCount: (token: string, type: string) => number
}

export type CheckKind = 'content' | 'structure' | 'form'

export interface CorpusCheck {
  kind: CheckKind
  label: string
  fn: (c: CorpusContext) => boolean
}

export interface CorpusTest {
  id: string
  title: string
  /** Body XML of the test, placed after its section heading. */
  xml: string
  keep: Array<{ token: string, ci?: boolean }>
  drop: Array<{ token: string, why: string }>
  checks: CorpusCheck[]
  /** Whether the kept sentinels must stay in source order. */
  order: boolean
}

interface CorpusTestSpec {
  title: string
  xml: string
  keep?: Array<string | { token: string, ci: boolean }>
  drop?: Array<[string, string]>
  checks?: CorpusCheck[]
  order?: boolean
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS = [
  `xmlns:w="${W}"`,
  `xmlns:r="${R}"`,
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'mc:Ignorable="w14"'
].join(' ')
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const DATE = '2026-12-01T00:00:00Z'
const REV = `w:author="Tester" w:date="${DATE}"`

// ---------------------------------------------------------------- XML helpers

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const t = (s: string): string => `<w:t xml:space="preserve">${esc(s)}</w:t>`
const run = (inner: string, rPr = ''): string => `<w:r>${rPr !== '' ? `<w:rPr>${rPr}</w:rPr>` : ''}${inner}</w:r>`
const r = (s: string, rPr = ''): string => run(t(s), rPr)
const p = (inner: string, pPr = ''): string => `<w:p>${pPr !== '' ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`
const styled = (style: string, inner: string, extra = ''): string => p(inner, `<w:pStyle w:val="${style}"/>${extra}`)
const li = (numId: number, lvl: number, inner: string): string =>
  p(inner, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${numId}"/></w:numPr>`)
const tc = (inner: string, tcPr = '', w = 3000): string =>
  `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${tcPr}</w:tcPr>${inner}</w:tc>`
const tr = (cells: string[], trPr = ''): string =>
  `<w:tr>${trPr !== '' ? `<w:trPr>${trPr}</w:trPr>` : ''}${cells.join('')}</w:tr>`
const BORDERS = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`)
  .join('')
const tbl = (rows: string[], grid = [3000, 3000, 3000]): string =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${BORDERS}</w:tblBorders></w:tblPr>` +
  `<w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
const cell = (s: string, tcPr = '', w = 3000): string => tc(p(r(s)), tcPr, w)
const fldChar = (type: string, inner = ''): string => run(`<w:fldChar w:fldCharType="${type}">${inner}</w:fldChar>`)
const instr = (s: string): string => run(`<w:instrText xml:space="preserve">${esc(s)}</w:instrText>`)
/** Complex field: begin / instruction / separate / cached result / end. */
const fld = (code: string, result: string, ffData = ''): string =>
  fldChar('begin', ffData) + instr(code) + fldChar('separate') + result + fldChar('end')
const PG_PORTRAIT = '<w:pgSz w:w="11906" w:h="16838"/>'
const PG_LANDSCAPE = '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
const PG_MAR =
  '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>'
const HDR_REFS =
  '<w:headerReference w:type="default" r:id="rIdHdr"/><w:footerReference w:type="default" r:id="rIdFtr"/>'

const EMU = 9525

function picture (id: number, rel: string, descr: string, wPx: number, hPx: number, floating: boolean): string {
  const cx = wPx * EMU
  const cy = hPx * EMU
  const graphic =
    `<wp:docPr id="${id}" name="Picture ${id}" descr="${esc(descr)}"/><wp:cNvGraphicFramePr/>` +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic>'
  const body = floating
    ? '<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251659264" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">' +
      '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>3600000</wp:posOffset></wp:positionH>' +
      '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
      `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/>${graphic}</wp:anchor>`
    : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>${graphic}</wp:inline>`
  return run(`<w:drawing>${body}</w:drawing>`)
}

function textBox (id: number, inner: string): string {
  const cx = 288 * EMU
  const cy = 48 * EMU
  return run(
    '<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>' +
      `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${id}" name="Text Box ${id}"/><wp:cNvGraphicFramePr/>` +
      '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp>' +
      '<wps:cNvSpPr txBox="1"/>' +
      `<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
      '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr>' +
      `<wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx><wps:bodyPr/>` +
      '</wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice>' +
      '<mc:Fallback><w:pict><v:shape type="#_x0000_t202" style="width:216pt;height:36pt">' +
      `<v:textbox><w:txbxContent>${inner}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent>`
  )
}

// ---------------------------------------------------------------- check helpers

const content = (label: string, fn: (c: CorpusContext) => boolean): CorpusCheck => ({ kind: 'content', label, fn })
const structure = (label: string, fn: (c: CorpusContext) => boolean): CorpusCheck => ({ kind: 'structure', label, fn })
const form = (label: string, fn: (c: CorpusContext) => boolean): CorpusCheck => ({ kind: 'form', label, fn })
const hasMark =
  (tok: string, type: string) =>
  (c: CorpusContext): boolean =>
    c.mark(tok, type) !== undefined
const inside =
  (tok: string, type: string, n = 1) =>
  (c: CorpusContext): boolean =>
    c.ancCount(tok, type) >= n
const align =
  (tok: string, value: string) =>
  (c: CorpusContext): boolean =>
    c.anc(tok).some((n) => n.attrs != null && n.attrs.textAlign === value)
const isCell = (n: MarkupNode): boolean => /^table(Cell|Header)$/.test(n.type)
const paraAttr =
  (tok: string) =>
  (c: CorpusContext): boolean =>
    c
      .anc(tok)
      .some(
        (n) => n.type === 'paragraph' && Object.entries(n.attrs ?? {}).some(([k, v]) => k !== 'textAlign' && v != null)
      )
const attrsOf = (c: CorpusContext, tok: string): string => JSON.stringify(c.anc(tok).map((n) => n.attrs ?? {}))

// ---------------------------------------------------------------- the 50 tests

const specs: CorpusTestSpec[] = [
  {
    title: 'Plain paragraph',
    xml: p(r('ZQ01A plain paragraph of text, split over ') + r('two runs. ZQ01B')),
    keep: ['ZQ01A', 'ZQ01B']
  },
  {
    title: 'Unicode: accents, typographic punctuation, NBSP, CJK, emoji',
    xml:
      p(r('ZQ02A é è à ç œ Æ « guillemets » “quotes” – — … € ° µ ± ≤ ≥ Ω')) +
      p(r('ZQ02B 10\u00A0km 25\u202F°C 漢字 😀')),
    keep: ['ZQ02A', 'ZQ02B'],
    checks: [
      content('accented and typographic characters unchanged', (c) =>
        c.has('é è à ç œ Æ « guillemets » “quotes” – — … € ° µ ± ≤ ≥ Ω')
      ),
      content('non-breaking spaces kept (10 km, 25 °C)', (c) => c.has('10\u00A0km') && c.has('25\u202F°C')),
      content('CJK and emoji unchanged', (c) => c.has('漢字 😀'))
    ]
  },
  {
    title: 'Built-in headings 1 to 6',
    xml: [1, 2, 3, 4, 5, 6].map((n) => styled(`Heading${n}`, r(`ZQ03${'ABCDEF'[n - 1]} heading level ${n}`))).join(''),
    keep: ['ZQ03A', 'ZQ03B', 'ZQ03C', 'ZQ03D', 'ZQ03E', 'ZQ03F'],
    checks: [1, 2, 3, 4, 5, 6].map((n) =>
      structure(`Heading ${n} imported as heading level ${n}`, (c) =>
        c.anc(`ZQ03${'ABCDEF'[n - 1]}`).some((a) => a.type === 'heading' && Number(a.attrs?.level) === n)
      )
    )
  },
  {
    title: 'Custom heading style (outline level) and Title style',
    xml:
      styled('TxCustomTitle', r('ZQ04A custom style with outline level 1')) + styled('Title', r('ZQ04B title style')),
    keep: ['ZQ04A', 'ZQ04B'],
    checks: [
      structure('custom style with outline level 1 imported as heading', inside('ZQ04A', 'heading')),
      form(
        'Title style stands out from body text',
        (c) => c.ancCount('ZQ04B', 'heading') > 0 || c.mark('ZQ04B', 'bold') !== undefined
      )
    ]
  },
  {
    title: 'Bold, italic, underline, strikethrough',
    xml: p(
      r('ZQ05A', '<w:b/>') +
        r(' ') +
        r('ZQ05B', '<w:i/>') +
        r(' ') +
        r('ZQ05C', '<w:u w:val="single"/>') +
        r(' ') +
        r('ZQ05D', '<w:strike/>') +
        r(' ') +
        r('ZQ05E', '<w:dstrike/>') +
        r(' ') +
        r('ZQ05F', '<w:b/><w:i/>')
    ),
    keep: ['ZQ05A', 'ZQ05B', 'ZQ05C', 'ZQ05D', 'ZQ05E', 'ZQ05F'],
    checks: [
      form('bold', hasMark('ZQ05A', 'bold')),
      form('italic', hasMark('ZQ05B', 'italic')),
      form('underline', hasMark('ZQ05C', 'underline')),
      form('strikethrough', hasMark('ZQ05D', 'strike')),
      form('double strikethrough', hasMark('ZQ05E', 'strike')),
      form('bold + italic', (c) => c.mark('ZQ05F', 'bold') !== undefined && c.mark('ZQ05F', 'italic') !== undefined)
    ]
  },
  {
    title: 'Superscript and subscript',
    xml:
      p(
        r('ZQ06A m') +
          r('2', '<w:vertAlign w:val="superscript"/>') +
          r(' and H') +
          r('2', '<w:vertAlign w:val="subscript"/>') +
          r('O ZQ06B')
      ) + p(r('ZQ06C', '<w:vertAlign w:val="superscript"/>') + r(' ') + r('ZQ06D', '<w:vertAlign w:val="subscript"/>')),
    keep: ['ZQ06A', 'ZQ06B', 'ZQ06C', 'ZQ06D'],
    checks: [
      content('superscript kept (m2 must not read as plain "m2")', hasMark('ZQ06C', 'superscript')),
      content('subscript kept', hasMark('ZQ06D', 'subscript'))
    ]
  },
  {
    title: 'Font colour, highlight, size, family, run shading',
    xml: p(
      r('ZQ07A', '<w:color w:val="FF0000"/>') +
        r(' ') +
        r('ZQ07B', '<w:highlight w:val="yellow"/>') +
        r(' ') +
        r('ZQ07C', '<w:sz w:val="56"/>') +
        r(' ') +
        r('ZQ07D', '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>') +
        r(' ') +
        r('ZQ07E', '<w:shd w:val="clear" w:color="auto" w:fill="00FF00"/>')
    ),
    keep: ['ZQ07A', 'ZQ07B', 'ZQ07C', 'ZQ07D', 'ZQ07E'],
    checks: [
      form('font colour', hasMark('ZQ07A', 'textColor')),
      form('highlight', hasMark('ZQ07B', 'highlight')),
      form('font size', hasMark('ZQ07C', 'textStyle')),
      form('font family', hasMark('ZQ07D', 'textStyle')),
      form('run shading', hasMark('ZQ07E', 'highlight'))
    ]
  },
  {
    title: 'All caps and small caps',
    xml: p(r('zq08a shown in capitals', '<w:caps/>')) + p(r('ZQ08B Small Caps', '<w:smallCaps/>')),
    keep: [{ token: 'zq08a', ci: true }, 'ZQ08B'],
    checks: [form('all-caps text reads in capitals as in Word', (c) => c.has('ZQ08A SHOWN IN CAPITALS'))]
  },
  {
    title: 'Paragraph alignment',
    xml:
      p(r('ZQ09A centred'), '<w:jc w:val="center"/>') +
      p(r('ZQ09B right'), '<w:jc w:val="right"/>') +
      p(
        r('ZQ09C justified justified justified justified justified justified justified justified justified'),
        '<w:jc w:val="both"/>'
      ),
    keep: ['ZQ09A', 'ZQ09B', 'ZQ09C'],
    checks: [
      form('centre alignment', align('ZQ09A', 'center')),
      form('right alignment', align('ZQ09B', 'right')),
      form('justified alignment', align('ZQ09C', 'justify'))
    ]
  },
  {
    title: 'Indentation and spacing',
    xml:
      p(r('ZQ10A left indent 2.54 cm'), '<w:ind w:left="1440"/>') +
      p(
        r('ZQ10B spacing before/after and double line spacing'),
        '<w:spacing w:before="480" w:after="480" w:line="480" w:lineRule="auto"/>'
      ),
    keep: ['ZQ10A', 'ZQ10B'],
    checks: [form('paragraph indent', paraAttr('ZQ10A')), form('paragraph spacing', paraAttr('ZQ10B'))]
  },
  {
    title: 'Tabs and repeated spaces',
    xml:
      p(r('ZQ11A') + run('<w:tab/>') + r('ZQ11B'), '<w:tabs><w:tab w:val="left" w:pos="4000"/></w:tabs>') +
      p(r('ZQ11C    ZQ11D')),
    keep: ['ZQ11A', 'ZQ11B', 'ZQ11C', 'ZQ11D'],
    checks: [
      content('tab still separates the two values', (c) => /ZQ11A\s+ZQ11B/.test(c.text)),
      form('tab kept as a tab character', (c) => c.has('ZQ11A\tZQ11B')),
      form('four consecutive spaces kept', (c) => c.has('ZQ11C    ZQ11D'))
    ]
  },
  {
    title: 'Line break, non-breaking hyphen, soft hyphen',
    xml:
      p(r('ZQ12A') + run('<w:br/>') + r('ZQ12B')) +
      p(r('ZQ12C') + run('<w:noBreakHyphen/>') + r('ZQ12D')) +
      p(r('ZQ12E') + run('<w:softHyphen/>') + r('ZQ12F')),
    keep: ['ZQ12A', 'ZQ12B', 'ZQ12C', 'ZQ12D', 'ZQ12E', 'ZQ12F'],
    checks: [
      content('line break still separates the two values', (c) => /ZQ12A\s+ZQ12B/.test(c.text)),
      content('non-breaking hyphen kept as a hyphen', (c) => /ZQ12C[-‐‑]ZQ12D/.test(c.text)),
      form('soft hyphen kept', (c) => c.has('ZQ12E\u00ADZQ12F'))
    ]
  },
  {
    title: 'Page break, page-break-before, section break with landscape section',
    xml:
      p(r('ZQ13A first block')) +
      p(run('<w:br w:type="page"/>') + r('ZQ13B second block')) +
      p(r('ZQ13C third block'), '<w:pageBreakBefore/>') +
      p('', `<w:sectPr>${HDR_REFS}${PG_PORTRAIT}${PG_MAR}</w:sectPr>`) +
      p(r('ZQ13D fourth block')) +
      p('', `<w:sectPr>${PG_LANDSCAPE}${PG_MAR}</w:sectPr>`),
    keep: ['ZQ13A', 'ZQ13B', 'ZQ13C', 'ZQ13D'],
    checks: [
      structure('explicit page breaks kept', (c) => /page/i.test(c.secJson)),
      form('landscape section kept', (c) => /landscape/i.test(c.secJson))
    ]
  },
  {
    title: 'Bullet list',
    xml: li(1, 0, r('ZQ14A')) + li(1, 0, r('ZQ14B')) + li(1, 0, r('ZQ14C')),
    keep: ['ZQ14A', 'ZQ14B', 'ZQ14C'],
    checks: [structure('imported as a bullet list', inside('ZQ14B', 'bulletList'))]
  },
  {
    title: 'Nested bullet list, three levels',
    xml:
      li(1, 0, r('ZQ15A level 1')) +
      li(1, 1, r('ZQ15B level 2')) +
      li(1, 2, r('ZQ15C level 3')) +
      li(1, 0, r('ZQ15D level 1')),
    keep: ['ZQ15A', 'ZQ15B', 'ZQ15C', 'ZQ15D'],
    checks: [
      structure('level 2 nested', (c) => c.ancCount('ZQ15B', 'bulletList') === 2),
      structure('level 3 nested', (c) => c.ancCount('ZQ15C', 'bulletList') === 3),
      structure('back to level 1', (c) => c.ancCount('ZQ15D', 'bulletList') === 1)
    ]
  },
  {
    title: 'Numbered list (1. 2. 3.)',
    xml: li(2, 0, r('ZQ16A')) + li(2, 0, r('ZQ16B')) + li(2, 0, r('ZQ16C')),
    keep: ['ZQ16A', 'ZQ16B', 'ZQ16C'],
    checks: [structure('imported as an ordered list', inside('ZQ16B', 'orderedList'))]
  },
  {
    title: 'Numbered lists with a) / I. / §1 formats',
    xml:
      li(3, 0, r('ZQ17A item a)')) +
      li(3, 0, r('ZQ17B item b)')) +
      p(r('between lists')) +
      li(4, 0, r('ZQ17C item I.')) +
      li(4, 0, r('ZQ17D item II.')) +
      p(r('between lists')) +
      li(5, 0, r('ZQ17E item with paragraph sign')),
    keep: ['ZQ17A', 'ZQ17B', 'ZQ17C', 'ZQ17D', 'ZQ17E'],
    checks: [
      structure('lower-letter numbering kept', (c) => /alpha|letter|"a"/i.test(attrsOf(c, 'ZQ17A'))),
      structure('upper-roman numbering kept', (c) => /roman|"I"/i.test(attrsOf(c, 'ZQ17C'))),
      structure('"§1" number text kept', (c) => c.sec.includes('§') || attrsOf(c, 'ZQ17E').includes('§'))
    ]
  },
  {
    title: 'Multilevel legal numbering (1. / 1.1. / 1.1.1.)',
    xml:
      li(6, 0, r('ZQ18A first level')) +
      li(6, 1, r('ZQ18B second level')) +
      li(6, 2, r('ZQ18C third level')) +
      li(6, 1, r('ZQ18D second level')),
    keep: ['ZQ18A', 'ZQ18B', 'ZQ18C', 'ZQ18D'],
    checks: [
      structure(
        'hierarchy readable (nested list, or composite numbers as text)',
        (c) =>
          (c.ancCount('ZQ18C', 'orderedList') === 3 && c.ancCount('ZQ18D', 'orderedList') === 2) ||
          (/1\.1\.1\.\s*ZQ18C/.test(c.sec) && /1\.2\.\s*ZQ18D/.test(c.sec))
      ),
      structure(
        'composite numbers (1.1.1.) kept',
        (c) => /1\.1\.1\.\s*ZQ18C/.test(c.sec) || /1\.1\.1|legal|multilevel/i.test(attrsOf(c, 'ZQ18C'))
      )
    ]
  },
  {
    title: 'Numbered list starting at 5',
    xml: li(7, 0, r('ZQ19A must be number 5')) + li(7, 0, r('ZQ19B must be number 6')),
    keep: ['ZQ19A', 'ZQ19B'],
    checks: [
      structure('list starts at 5', (c) =>
        c.anc('ZQ19A').some((n) => n.type === 'orderedList' && Number(n.attrs?.start) === 5)
      )
    ]
  },
  {
    title: 'Auto-numbered headings ("Article 1", "Article 2")',
    xml:
      styled(
        'Heading3',
        r('ZQ20A first numbered heading'),
        '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="8"/></w:numPr>'
      ) +
      p(r('Text under the first numbered heading.')) +
      styled(
        'Heading3',
        r('ZQ20B second numbered heading'),
        '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="8"/></w:numPr>'
      ),
    keep: ['ZQ20A', 'ZQ20B'],
    checks: [
      structure('still a heading', (c) => c.ancCount('ZQ20A', 'heading') === 1 && c.ancCount('ZQ20B', 'heading') === 1),
      structure(
        'heading numbers ("Article 1", "Article 2") kept',
        (c) => /Article 1\s*ZQ20A/.test(c.sec) && /Article 2\s*ZQ20B/.test(c.sec)
      )
    ]
  },
  {
    title: 'Table 3x3 with header row',
    xml: tbl([
      tr([cell('ZQ21A'), cell('ZQ21B'), cell('ZQ21C')], '<w:tblHeader/>'),
      tr([cell('ZQ21D'), cell('ZQ21E'), cell('ZQ21F')]),
      tr([cell('ZQ21G'), cell('ZQ21H'), cell('ZQ21I')])
    ]),
    keep: ['ZQ21A', 'ZQ21B', 'ZQ21C', 'ZQ21D', 'ZQ21E', 'ZQ21F', 'ZQ21G', 'ZQ21H', 'ZQ21I'],
    checks: [
      structure('imported as a table with 3 rows', (c) => c.secNodes('tableRow').length === 3),
      structure(
        'each value in its own cell',
        (c) => c.secNodes('tableCell').length + c.secNodes('tableHeader').length === 9
      ),
      form('header row marked as header', inside('ZQ21A', 'tableHeader'))
    ]
  },
  {
    title: 'Table with horizontally merged cells',
    xml: tbl([
      tr([cell('ZQ22A spans two columns', '<w:gridSpan w:val="2"/>', 6000), cell('ZQ22B')]),
      tr([cell('ZQ22C'), cell('ZQ22D'), cell('ZQ22E')])
    ]),
    keep: ['ZQ22A', 'ZQ22B', 'ZQ22C', 'ZQ22D', 'ZQ22E'],
    checks: [structure('colspan = 2', (c) => c.anc('ZQ22A').some((n) => isCell(n) && Number(n.attrs?.colspan) === 2))]
  },
  {
    title: 'Table with vertically merged cells',
    xml: tbl([
      tr([cell('ZQ23A spans two rows', '<w:vMerge w:val="restart"/>'), cell('ZQ23B'), cell('ZQ23C')]),
      tr([tc(p(''), '<w:vMerge/>'), cell('ZQ23D'), cell('ZQ23E')])
    ]),
    keep: ['ZQ23A', 'ZQ23B', 'ZQ23C', 'ZQ23D', 'ZQ23E'],
    checks: [
      structure('rowspan = 2', (c) => c.anc('ZQ23A').some((n) => isCell(n) && Number(n.attrs?.rowspan) === 2)),
      structure('second row keeps 2 real cells', (c) => {
        const rows = c.secNodes('tableRow')
        return rows.length === 2 && (rows[1].content ?? []).length === 2
      })
    ]
  },
  {
    title: 'Nested table',
    xml: tbl(
      [
        tr([
          tc(
            p(r('ZQ24A outer cell')) +
              tbl([tr([cell('ZQ24B inner', '', 2000), cell('ZQ24C inner', '', 2000)])], [2000, 2000]) +
              p(''),
            '',
            4500
          ),
          cell('ZQ24D outer cell', '', 4500)
        ])
      ],
      [4500, 4500]
    ),
    keep: ['ZQ24A', 'ZQ24B', 'ZQ24C', 'ZQ24D'],
    checks: [
      structure(
        'inner table still nested in the outer cell',
        (c) => c.ancCount('ZQ24B', 'table') === 2 && c.ancCount('ZQ24D', 'table') === 1
      )
    ]
  },
  {
    title: 'Table cell shading and column widths',
    xml: tbl(
      [
        tr([
          cell('ZQ25A yellow cell', '<w:shd w:val="clear" w:color="auto" w:fill="FFFF00"/>', 1500),
          cell('ZQ25B wide cell', '', 7500)
        ])
      ],
      [1500, 7500]
    ),
    keep: ['ZQ25A', 'ZQ25B'],
    checks: [
      form('cell shading', (c) => c.anc('ZQ25A').some((n) => isCell(n) && n.attrs?.backgroundColor != null)),
      form('column widths', (c) => c.anc('ZQ25B').some((n) => isCell(n) && n.attrs?.colwidth != null))
    ]
  },
  {
    title: 'Table cell with several paragraphs and a list',
    xml: tbl(
      [
        tr([
          tc(
            p(r('ZQ26A first paragraph')) +
              p(r('ZQ26B second paragraph')) +
              li(1, 0, r('ZQ26C bullet')) +
              li(1, 0, r('ZQ26D bullet')) +
              p(r('ZQ26E last paragraph')),
            '',
            6000
          ),
          cell('ZQ26F')
        ])
      ],
      [6000, 3000]
    ),
    keep: ['ZQ26A', 'ZQ26B', 'ZQ26C', 'ZQ26D', 'ZQ26E', 'ZQ26F'],
    checks: [
      structure(
        'list stays inside the cell',
        (c) => c.ancCount('ZQ26C', 'bulletList') === 1 && c.ancCount('ZQ26C', 'tableCell') === 1
      ),
      content(
        'paragraphs in the cell not merged',
        (c) => /ZQ26A first paragraph\s+ZQ26B/.test(c.text) && /ZQ26D bullet\s+ZQ26E/.test(c.text)
      )
    ]
  },
  {
    title: 'External hyperlink',
    xml: p(
      r('See ') +
        `<w:hyperlink r:id="rIdLink1" w:history="1">${r('ZQ27A link text', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>` +
        r(' ZQ27B.')
    ),
    keep: ['ZQ27A', 'ZQ27B'],
    checks: [
      structure('link target kept', (c) =>
        String(c.mark('ZQ27A', 'link')?.attrs?.href ?? '').includes('example.com/zq27')
      )
    ]
  },
  {
    title: 'Bookmark and internal link',
    xml:
      p(
        '<w:bookmarkStart w:id="28" w:name="zq28_target"/>' + r('ZQ28A bookmarked text') + '<w:bookmarkEnd w:id="28"/>'
      ) +
      p(
        r('Go to ') +
          `<w:hyperlink w:anchor="zq28_target" w:history="1">${r('ZQ28B internal link', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`
      ),
    keep: ['ZQ28A', 'ZQ28B'],
    checks: [
      structure('internal link kept', (c) =>
        String(c.mark('ZQ28B', 'link')?.attrs?.href ?? '').includes('zq28_target')
      ),
      structure('bookmark (link target) kept', (c) => (c.secJson.match(/zq28_target/g) ?? []).length >= 2)
    ]
  },
  {
    title: 'Hyperlink stored as a field',
    xml: p(
      r('See ') +
        fld(' HYPERLINK "https://example.com/zq29" ', r('ZQ29A field link', '<w:rStyle w:val="Hyperlink"/>')) +
        r(' ZQ29B.')
    ),
    keep: ['ZQ29A', 'ZQ29B'],
    drop: [['HYPERLINK', 'field instruction leaked into the text']],
    checks: [
      structure('link target kept', (c) =>
        String(c.mark('ZQ29A', 'link')?.attrs?.href ?? '').includes('example.com/zq29')
      )
    ]
  },
  {
    title: 'Fields with cached results (cross-reference, date, document property, author)',
    xml:
      p(r('Cross-reference: ') + fld(' REF zq28_target \\h \\* MERGEFORMAT ', r('ZQ30A'))) +
      p(r('Date: ') + fld(' DATE \\@ "yyyy-MM-dd" ', r('ZQ30B 2026-12-01'))) +
      p(r('Property: ') + fld(' DOCPROPERTY "Reference" ', r('ZQ30C TM-2 v1.0'))) +
      p(r('Author: ') + `<w:fldSimple w:instr=" AUTHOR ">${r('ZQ30D')}</w:fldSimple>`),
    keep: ['ZQ30A', 'ZQ30B', 'ZQ30C', 'ZQ30D'],
    drop: [
      ['MERGEFORMAT', 'field instruction leaked into the text'],
      ['DOCPROPERTY', 'field instruction leaked into the text']
    ],
    checks: [content('field values unchanged', (c) => c.has('ZQ30B 2026-12-01') && c.has('ZQ30C TM-2 v1.0'))]
  },
  {
    title: 'Table of contents',
    xml:
      '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>' +
      styled(
        'TOC1',
        fldChar('begin') +
          instr(' TOC \\o "1-3" \\h \\z \\u ') +
          fldChar('separate') +
          `<w:hyperlink w:anchor="zq28_target" w:history="1">${r('ZQ31A Introduction') + run('<w:tab/>') + r('3')}</w:hyperlink>`,
        '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9062"/></w:tabs>'
      ) +
      styled(
        'TOC1',
        `<w:hyperlink w:anchor="zq28_target" w:history="1">${r('ZQ31B Scope') + run('<w:tab/>') + r('5')}</w:hyperlink>`,
        '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9062"/></w:tabs>'
      ) +
      p(fldChar('end')) +
      '</w:sdtContent></w:sdt>',
    keep: ['ZQ31A', 'ZQ31B'],
    drop: [['TOC \\o', 'field instruction leaked into the text']],
    checks: [
      content(
        'page numbers kept and not glued to the titles',
        (c) => /ZQ31A Introduction\s+3/.test(c.text) && /ZQ31B Scope\s+5/.test(c.text)
      ),
      structure('entries are still links', hasMark('ZQ31A', 'link'))
    ]
  },
  {
    title: 'Caption with sequence number (SEQ)',
    xml: styled(
      'Caption',
      r('Figure ') + `<w:fldSimple w:instr=" SEQ Figure \\* ARABIC ">${r('1')}</w:fldSimple>` + r(' ZQ32A caption text')
    ),
    keep: ['ZQ32A'],
    checks: [content('caption number kept ("Figure 1")', (c) => c.text.includes('Figure 1 ZQ32A'))]
  },
  {
    title: 'Footnote',
    order: false,
    xml: p(
      r('ZQ33A text with a footnote') +
        run('<w:footnoteReference w:id="1"/>', '<w:rStyle w:val="FootnoteReference"/>') +
        r(' ZQ33C after the reference.')
    ),
    keep: ['ZQ33A', 'ZQ33B', 'ZQ33C'],
    checks: [
      structure('footnote call kept in the text', (c) => /ZQ33A text with a footnote\s*\S+\s*ZQ33C/.test(c.text))
    ]
  },
  {
    title: 'Endnote',
    order: false,
    xml: p(
      r('ZQ34A text with an endnote') +
        run('<w:endnoteReference w:id="1"/>', '<w:rStyle w:val="EndnoteReference"/>') +
        r(' ZQ34C after the reference.')
    ),
    keep: ['ZQ34A', 'ZQ34B', 'ZQ34C'],
    checks: [structure('endnote call kept in the text', (c) => /ZQ34A text with an endnote\s*\S+\s*ZQ34C/.test(c.text))]
  },
  {
    title: 'Comment',
    order: false,
    xml: p(
      r('Before ') +
        '<w:commentRangeStart w:id="1"/>' +
        r('ZQ35A commented text') +
        '<w:commentRangeEnd w:id="1"/>' +
        run('<w:commentReference w:id="1"/>') +
        r(' after.')
    ),
    keep: ['ZQ35A'],
    checks: [structure('comment body kept (ZQ35B)', (c) => c.fullJson.includes('ZQ35B'))]
  },
  {
    title: 'Tracked change: insertion',
    xml: p(r('ZQ36A ') + `<w:ins w:id="361" ${REV}>${r('ZQ36B inserted ')}</w:ins>` + r('ZQ36C')),
    keep: ['ZQ36A', 'ZQ36B', 'ZQ36C']
  },
  {
    title: 'Tracked change: deletion',
    xml: p(
      r('ZQ37A ') +
        `<w:del w:id="371" ${REV}><w:r><w:delText xml:space="preserve">ZQ37B deleted </w:delText></w:r></w:del>` +
        r('ZQ37C')
    ),
    keep: ['ZQ37A', 'ZQ37C'],
    drop: [['ZQ37B', 'text deleted with track changes came back']]
  },
  {
    title: 'Tracked change: move',
    xml: p(
      `<w:moveFromRangeStart w:id="381" ${REV} w:name="move1"/><w:moveFrom w:id="382" ${REV}>${r('ZQ38A moved from here ')}</w:moveFrom><w:moveFromRangeEnd w:id="381"/>` +
        r('ZQ38B stays ') +
        `<w:moveToRangeStart w:id="383" ${REV} w:name="move1"/><w:moveTo w:id="384" ${REV}>${r('ZQ38C moved to here')}</w:moveTo><w:moveToRangeEnd w:id="383"/>`
    ),
    keep: ['ZQ38B', 'ZQ38C'],
    drop: [['ZQ38A', 'text at the old position of a tracked move came back']]
  },
  {
    title: 'Hidden text',
    xml: p(r('ZQ39A visible ') + r('ZQ39B hidden ', '<w:vanish/>') + r('ZQ39C visible')),
    keep: ['ZQ39A', 'ZQ39C'],
    drop: [['ZQ39B', 'hidden text revealed']]
  },
  {
    title: 'Page header and footer',
    order: false,
    xml: p(r('ZQ40C body paragraph; the page header and the page footer hold one sentinel each.')),
    keep: ['ZQ40A', 'ZQ40B', 'ZQ40C']
  },
  {
    title: 'Text box',
    xml:
      p(r('ZQ41A before the text box')) +
      p(textBox(41, p(r('ZQ41B inside the text box')))) +
      p(r('ZQ41C after the text box')),
    keep: ['ZQ41A', 'ZQ41B', 'ZQ41C']
  },
  {
    title: 'Inline image with alt text',
    xml: p(
      r('ZQ42B before the image ') +
        picture(42, 'rIdImg1', 'ZQ42A alt text', 128, 64, false) +
        r(' ZQ42C after the image')
    ),
    keep: ['ZQ42B', 'ZQ42C'],
    checks: [
      content('image imported', (c) => c.secNodes('image').length === 1),
      structure('alt text kept (ZQ42A)', (c) => c.secJson.includes('ZQ42A'))
    ]
  },
  {
    title: 'Floating (anchored) image',
    xml: p(picture(43, 'rIdImg2', 'ZQ43A alt text', 128, 64, true) + r('ZQ43B paragraph the image is anchored to')),
    keep: ['ZQ43B'],
    checks: [
      content('image imported', (c) => c.secNodes('image').length === 1),
      structure('alt text kept (ZQ43A)', (c) => c.secJson.includes('ZQ43A'))
    ]
  },
  {
    title: 'Content controls: text, drop-down, date, block',
    xml:
      p(
        r('Text: ') +
          `<w:sdt><w:sdtPr><w:alias w:val="Reference"/><w:text/></w:sdtPr><w:sdtContent>${r('ZQ44A')}</w:sdtContent></w:sdt>`
      ) +
      p(
        r('Choice: ') +
          '<w:sdt><w:sdtPr><w:dropDownList><w:listItem w:displayText="ZQ44X not chosen" w:value="x"/><w:listItem w:displayText="ZQ44B chosen" w:value="b"/></w:dropDownList></w:sdtPr>' +
          `<w:sdtContent>${r('ZQ44B chosen')}</w:sdtContent></w:sdt>`
      ) +
      p(
        r('Date: ') +
          `<w:sdt><w:sdtPr><w:date w:fullDate="${DATE}"><w:dateFormat w:val="yyyy-MM-dd"/><w:lid w:val="en-US"/><w:storeMappedDataAs w:val="dateTime"/><w:calendar w:val="gregorian"/></w:date></w:sdtPr>` +
          `<w:sdtContent>${r('ZQ44C 2026-12-01')}</w:sdtContent></w:sdt>`
      ) +
      `<w:sdt><w:sdtPr><w:alias w:val="Block"/></w:sdtPr><w:sdtContent>${p(r('ZQ44D block-level content control'))}</w:sdtContent></w:sdt>`,
    keep: ['ZQ44A', 'ZQ44B', 'ZQ44C', 'ZQ44D'],
    drop: [['ZQ44X', 'unselected drop-down option leaked into the text']]
  },
  {
    title: 'Checkbox content controls',
    xml: ['1', '0']
      .map((on, i) =>
        p(
          `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${on}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr>` +
            `<w:sdtContent>${r(on === '1' ? '☒' : '☐', '<w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/>')}</w:sdtContent></w:sdt>` +
            r(i === 0 ? ' ZQ45A must be checked' : ' ZQ45B must be unchecked')
        )
      )
      .join(''),
    keep: ['ZQ45A', 'ZQ45B'],
    checks: [
      content(
        'checked state kept',
        (c) => /[☒☑✓✔]\s*ZQ45A/.test(c.text) || c.anc('ZQ45A').some((n) => n.attrs?.checked === true)
      ),
      content(
        'unchecked state kept',
        (c) => /☐\s*ZQ45B/.test(c.text) || c.anc('ZQ45B').some((n) => n.attrs?.checked === false)
      )
    ]
  },
  {
    title: 'Legacy form fields: text, checkbox, drop-down',
    xml:
      p(
        r('Text: ') +
          fld(
            ' FORMTEXT ',
            r('ZQ46A typed value'),
            '<w:ffData><w:name w:val="Text1"/><w:enabled/><w:calcOnExit w:val="0"/><w:textInput><w:default w:val="ZQ46Y default"/></w:textInput></w:ffData>'
          )
      ) +
      p(
        fldChar(
          'begin',
          '<w:ffData><w:name w:val="Check1"/><w:enabled/><w:calcOnExit w:val="0"/><w:checkBox><w:sizeAuto/><w:default w:val="1"/></w:checkBox></w:ffData>'
        ) +
          instr(' FORMCHECKBOX ') +
          fldChar('separate') +
          fldChar('end') +
          r(' ZQ46B must be checked')
      ) +
      p(
        r('Choice: ') +
          fldChar(
            'begin',
            '<w:ffData><w:name w:val="Dropdown1"/><w:enabled/><w:calcOnExit w:val="0"/><w:ddList><w:result w:val="1"/><w:listEntry w:val="ZQ46X not chosen"/><w:listEntry w:val="ZQ46C chosen"/></w:ddList></w:ffData>'
          ) +
          instr(' FORMDROPDOWN ') +
          fldChar('separate') +
          fldChar('end') +
          r(' ZQ46D after the drop-down')
      ),
    keep: ['ZQ46A', 'ZQ46B', 'ZQ46C', 'ZQ46D'],
    drop: [
      ['ZQ46Y', 'default value of a filled form field leaked'],
      ['ZQ46X', 'unselected drop-down option leaked'],
      ['FORMTEXT', 'field instruction leaked into the text']
    ],
    checks: [content('checked state kept', (c) => /[☒☑✓✔]\s*ZQ46B/.test(c.text))]
  },
  {
    title: 'Symbol characters (w:sym, Wingdings / Symbol fonts)',
    xml:
      p(run('<w:sym w:font="Wingdings" w:char="F0FC"/>') + r(' ZQ47A item preceded by a check mark')) +
      p(r('ZQ47B x ') + run('<w:sym w:font="Symbol" w:char="F0B3"/>') + r(' 5 ZQ47C')),
    keep: ['ZQ47A', 'ZQ47B', 'ZQ47C'],
    checks: [
      // A private-use code point (U+E000..U+F8FF) only shows with the original symbol font: not kept.
      content('check-mark symbol kept as a readable character', (c) =>
        /[^\s\uE000-\uF8FF][ \t]*ZQ47A/.test(c.sec.split('\n').find((l) => l.includes('ZQ47A')) ?? '')
      ),
      content('comparison operator kept in "x >= 5" as a readable character', (c) =>
        /ZQ47B x\s*[^\s\uE000-\uF8FF]+\s*5 ZQ47C/.test(c.text)
      )
    ]
  },
  {
    title: 'Right-to-left text (Hebrew, Arabic)',
    xml:
      p(r('ZQ48A ') + r('שלום עולם', '<w:rtl/>') + r(' ZQ48B'), '<w:bidi/>') +
      p(r('مرحبا بالعالم', '<w:rtl/>') + r(' ZQ48C'), '<w:bidi/>'),
    keep: ['ZQ48A', 'ZQ48B', 'ZQ48C'],
    checks: [
      content('Hebrew and Arabic text unchanged', (c) => c.has('שלום עולם') && c.has('مرحبا بالعالم')),
      form('right-to-left direction kept', (c) => /rtl/i.test(c.secJson))
    ]
  },
  {
    title: 'Equation (Office Math)',
    xml: p(
      r('ZQ49A the formula is ') +
        '<m:oMath><m:r><m:t>ZQ49B=</m:t></m:r><m:f><m:num><m:r><m:t>ZQ49C</m:t></m:r></m:num><m:den><m:r><m:t>ZQ49D</m:t></m:r></m:den></m:f></m:oMath>' +
        r(' ZQ49E after the formula')
    ),
    keep: ['ZQ49A', 'ZQ49B', 'ZQ49C', 'ZQ49D', 'ZQ49E']
  },
  {
    title: 'Runs split by proofing marks, bookmarks, smart tags, custom XML',
    xml: p(
      r('ZQ5') +
        '<w:proofErr w:type="spellStart"/>' +
        r('0A') +
        '<w:proofErr w:type="spellEnd"/>' +
        r(' ') +
        r('ZQ5') +
        '<w:bookmarkStart w:id="50" w:name="zq50_mid"/><w:bookmarkEnd w:id="50"/>' +
        r('0B') +
        r(' ') +
        `<w:smartTag w:uri="urn:schemas-microsoft-com:office:smarttags" w:element="place">${r('ZQ50C')}</w:smartTag>` +
        r(' ') +
        `<w:customXml w:uri="urn:example" w:element="value">${r('ZQ50D')}</w:customXml>` +
        r(' ') +
        `<w:bdo w:val="ltr">${r('ZQ50E')}</w:bdo>`
    ),
    keep: ['ZQ50A', 'ZQ50B', 'ZQ50C', 'ZQ50D', 'ZQ50E']
  },
  {
    title: 'Double strikethrough written with a closing tag',
    xml: p(r('ZQ51A struck through twice', '<w:dstrike w:val="1"></w:dstrike>') + r(' ZQ51B after')),
    keep: ['ZQ51A', 'ZQ51B'],
    checks: [form('kept as strikethrough', hasMark('ZQ51A', 'strike'))]
  },
  {
    title: 'Numbered paragraphs and rows removed with tracked changes',
    xml:
      li(9, 0, r('ZQ52A first')) +
      li(9, 1, r('ZQ52B sub')) +
      p(
        `<w:del w:id="521" ${REV}><w:r><w:delText xml:space="preserve">ZQ52X deleted item</w:delText></w:r></w:del>`,
        `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="9"/></w:numPr><w:rPr><w:del w:id="522" ${REV}/></w:rPr>`
      ) +
      li(9, 1, r('ZQ52C next sub')) +
      li(10, 0, r('ZQ52D item')) +
      tbl(
        [
          // A numbered paragraph in a row deleted with tracked changes.
          tr(
            [
              tc(
                p(
                  `<w:del w:id="523" ${REV}><w:r><w:delText xml:space="preserve">ZQ52Y in a deleted row</w:delText></w:r></w:del>`,
                  '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr>'
                ),
                '',
                9000
              )
            ],
            `<w:del w:id="524" ${REV}/>`
          ),
          tr([tc(li(10, 0, r('ZQ52E item in a kept row')), '', 9000)])
        ],
        [9000]
      ) +
      p(r('between the lists')) +
      li(10, 0, r('ZQ52F must be number 3')),
    keep: ['ZQ52A', 'ZQ52B', 'ZQ52C', 'ZQ52D', 'ZQ52E', 'ZQ52F'],
    drop: [
      ['ZQ52X', 'text deleted with track changes came back'],
      ['ZQ52Y', 'text of a deleted row came back'],
      ['1.3.', 'a removed paragraph was numbered']
    ],
    checks: [
      content('the paragraph after a removed one keeps the right number', (c) => /1\.2\.\s*ZQ52C/.test(c.sec)),
      structure('a removed paragraph does not shift the numbering', (c) =>
        c.anc('ZQ52F').some((n) => n.type === 'orderedList' && Number(n.attrs?.start) === 3)
      )
    ]
  }
]

export const corpusTests: CorpusTest[] = specs.map((spec, i) => ({
  id: `DOCX-${String(i + 1).padStart(2, '0')}`,
  title: spec.title,
  xml: spec.xml,
  keep: (spec.keep ?? []).map((k) => (typeof k === 'string' ? { token: k } : k)),
  drop: (spec.drop ?? []).map(([token, why]) => ({ token, why })),
  checks: spec.checks ?? [],
  order: spec.order ?? true
}))

// ---------------------------------------------------------------- package parts

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return c >>> 0
})

function crc32 (data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** A plain PNG: a coloured rectangle with a black border. */
function png (w: number, h: number, [red, green, blue]: [number, number, number]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3
      const border = x < 4 || y < 4 || x >= w - 4 || y >= h - 4
      raw[o] = border ? 0 : red
      raw[o + 1] = border ? 0 : green
      raw[o + 2] = border ? 0 : blue
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function stylesXml (): string {
  const para = (id: string, name: string, pPr = '', rPr = ''): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `${pPr !== '' ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr !== '' ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`
  const chr = (id: string, name: string, rPr: string): string =>
    `<w:style w:type="character" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr>${rPr}</w:rPr></w:style>`
  const headings = [1, 2, 3, 4, 5, 6]
    .map((n) =>
      para(
        `Heading${n}`,
        `heading ${n}`,
        `<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/>`,
        `<w:b/><w:sz w:val="${36 - n * 2}"/>`
      )
    )
    .join('')
  return (
    `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:sz w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/>' +
    '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${BORDERS}</w:tblBorders></w:tblPr></w:style>` +
    headings +
    para('Title', 'Title', '<w:spacing w:after="240"/>', '<w:sz w:val="52"/>') +
    para(
      'TxCustomTitle',
      'Titre personnalise',
      '<w:keepNext/><w:outlineLvl w:val="0"/>',
      '<w:b/><w:color w:val="1F3864"/><w:sz w:val="30"/>'
    ) +
    para('ListParagraph', 'List Paragraph', '<w:ind w:left="720"/><w:contextualSpacing/>') +
    para('TOC1', 'toc 1', '<w:spacing w:after="100"/>') +
    para('Caption', 'caption', '', '<w:i/><w:sz w:val="18"/>') +
    para('FootnoteText', 'footnote text', '', '<w:sz w:val="20"/>') +
    para('EndnoteText', 'endnote text', '', '<w:sz w:val="20"/>') +
    chr('Hyperlink', 'Hyperlink', '<w:color w:val="0563C1"/><w:u w:val="single"/>') +
    chr('FootnoteReference', 'footnote reference', '<w:vertAlign w:val="superscript"/>') +
    chr('EndnoteReference', 'endnote reference', '<w:vertAlign w:val="superscript"/>') +
    '</w:styles>'
  )
}

function numberingXml (): string {
  const lvl = (i: number, fmt: string, text: string, start = 1): string =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="${start}"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
  const defs: Array<[string, string[]]> = [
    ['hybridMultilevel', [lvl(0, 'bullet', '•'), lvl(1, 'bullet', '◦'), lvl(2, 'bullet', '▪')]],
    ['hybridMultilevel', [lvl(0, 'decimal', '%1.'), lvl(1, 'lowerLetter', '%2.'), lvl(2, 'lowerRoman', '%3.')]],
    ['singleLevel', [lvl(0, 'lowerLetter', '%1)')]],
    ['singleLevel', [lvl(0, 'upperRoman', '%1.')]],
    ['singleLevel', [lvl(0, 'decimal', '§%1')]],
    ['multilevel', [lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2.'), lvl(2, 'decimal', '%1.%2.%3.')]],
    ['singleLevel', [lvl(0, 'decimal', '%1.', 5)]],
    ['singleLevel', [lvl(0, 'decimal', 'Article %1')]],
    // Lists of DOCX-52, apart from the others so that their counters start afresh.
    ['multilevel', [lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2.')]],
    ['singleLevel', [lvl(0, 'decimal', '%1.')]]
  ]
  return (
    `${XML}<w:numbering xmlns:w="${W}">` +
    defs
      .map(
        ([type, levels], i) =>
          `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="${type}"/>${levels.join('')}</w:abstractNum>`
      )
      .join('') +
    defs.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('') +
    '</w:numbering>'
  )
}

function notesXml (kind: 'footnote' | 'endnote', body: string): string {
  const tag = `w:${kind}`
  const Kind = kind[0].toUpperCase() + kind.slice(1)
  return (
    `${XML}<${tag}s ${NS}>` +
    `<${tag} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></${tag}>` +
    `<${tag} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></${tag}>` +
    `<${tag} w:id="1">${styled(`${Kind}Text`, run(`<w:${kind}Ref/>`, `<w:rStyle w:val="${Kind}Reference"/>`) + r(body))}</${tag}>` +
    `</${tag}s>`
  )
}

function documentXml (): string {
  const body = corpusTests.map((test) => styled('Heading2', r(`${test.id} ${test.title}`)) + test.xml).join('')
  return (
    `${XML}<w:document ${NS}><w:body>` +
    styled('Title', r('DOCX import corpus')) +
    p(
      r('Test corpus of packages/doc-convert. Each section exercises one Word construct; the ZQ tokens are sentinels.')
    ) +
    body +
    `<w:sectPr>${PG_PORTRAIT}${PG_MAR}</w:sectPr></w:body></w:document>`
  )
}

/** The corpus as a DOCX file: every test under a "DOCX-nn" heading. */
export async function buildCorpusDocx (): Promise<Buffer> {
  const zip = new JSZip()
  const ct = (part: string, type: string): string =>
    `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`
  zip.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      ct('document', 'document.main') +
      ct('styles', 'styles') +
      ct('numbering', 'numbering') +
      ct('footnotes', 'footnotes') +
      ct('endnotes', 'endnotes') +
      ct('comments', 'comments') +
      ct('header1', 'header') +
      ct('footer1', 'footer') +
      '</Types>'
  )
  zip.file(
    '_rels/.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`
  )
  const rel = (id: string, type: string, target: string, external = false): string =>
    `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`
  zip.file(
    'word/_rels/document.xml.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      rel('rIdStyles', 'styles', 'styles.xml') +
      rel('rIdNum', 'numbering', 'numbering.xml') +
      rel('rIdFn', 'footnotes', 'footnotes.xml') +
      rel('rIdEn', 'endnotes', 'endnotes.xml') +
      rel('rIdCom', 'comments', 'comments.xml') +
      rel('rIdHdr', 'header', 'header1.xml') +
      rel('rIdFtr', 'footer', 'footer1.xml') +
      rel('rIdImg1', 'image', 'media/image1.png') +
      rel('rIdImg2', 'image', 'media/image2.png') +
      rel('rIdLink1', 'hyperlink', 'https://example.com/zq27', true) +
      '</Relationships>'
  )
  zip.file('word/document.xml', documentXml())
  zip.file('word/styles.xml', stylesXml())
  zip.file('word/numbering.xml', numberingXml())
  zip.file('word/footnotes.xml', notesXml('footnote', ' ZQ33B footnote body'))
  zip.file('word/endnotes.xml', notesXml('endnote', ' ZQ34B endnote body'))
  zip.file(
    'word/comments.xml',
    `${XML}<w:comments ${NS}><w:comment w:id="1" ${REV} w:initials="T">${p(r('ZQ35B comment body'))}</w:comment></w:comments>`
  )
  zip.file('word/header1.xml', `${XML}<w:hdr ${NS}>${p(r('ZQ40A header text - TM-2 v1.0'))}</w:hdr>`)
  zip.file(
    'word/footer1.xml',
    `${XML}<w:ftr ${NS}>${p(r('ZQ40B footer text - page ') + fld(' PAGE ', r('1')), '<w:jc w:val="center"/>')}</w:ftr>`
  )
  zip.file('word/media/image1.png', png(128, 64, [220, 40, 40]))
  zip.file('word/media/image2.png', png(128, 64, [40, 80, 220]))
  return await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
