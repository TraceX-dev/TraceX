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

import JSZip from 'jszip'
import { expectedTextSegments } from './completeness'
import { ALIGN_MARKER, COLUMN_WIDTH_MARKER } from './markers'
import { numberParagraphs, type NumberingDefinitions, readNumbering } from './numbering'
import {
  applyEdits,
  attr,
  child,
  decodeEntities,
  type Edit,
  escapeXml,
  findDescendant,
  intAttr,
  isParagraphMarkRemoved,
  isSelfClosing,
  marker,
  parseXml,
  readStyles,
  type Styles,
  styleProperty,
  textRun,
  toggle,
  type XmlElement
} from './ooxml'

/**
 * What an import could not carry over, or carried over in a degraded form:
 * - `hidden-text`: hidden text was left out, as Word does when printing
 * - `formula`: an equation was flattened to one line of text
 * - `header-footer`: page headers / footers with text are not imported
 * - `comments`: review comments are not imported
 * - `heading-numbers`: automatic decimal heading numbers ("1.1.") are not imported as text
 * - `unsupported`: elements the converter does not know and skipped (listed in `details`)
 * - `missing-text`: text of the file that is absent from the result (excerpts in `details`)
 * - `unverified`: the file could not be read independently, so completeness was not checked
 *
 * @public
 */
export type DocxImportWarningCode =
  | 'hidden-text'
  | 'formula'
  | 'header-footer'
  | 'comments'
  | 'heading-numbers'
  | 'unsupported'
  | 'missing-text'
  | 'unverified'

/** @public */
export interface DocxImportWarning {
  code: DocxImportWarningCode
  /** Number of occurrences. */
  count: number
  details?: string[]
}

/** @public */
/** @public */
export interface PreprocessDocxOptions {
  /**
   * Heading levels (from level 1) the target document numbers by itself; their plain decimal
   * numbers ("1.", "1.1.") are left to it instead of being written as text. 0, the default,
   * writes every heading number as text.
   */
  numberedHeadingLevels?: number
}

/** @public */
export interface PreprocessedDocx {
  buffer: Buffer
  warnings: DocxImportWarning[]
  /**
   * Text the converted document must contain, read from the XML independently of the
   * converter (see `completeness.ts`). Undefined when the file could not be read.
   */
  expectedText?: string[][]
}

const DOCUMENT_PART = 'word/document.xml'
const CONTENT_PARTS = [DOCUMENT_PART, 'word/footnotes.xml', 'word/endnotes.xml']
const STYLES_PART = 'word/styles.xml'
const NUMBERING_PART = 'word/numbering.xml'
const COMMENTS_PART = 'word/comments.xml'
const HEADER_FOOTER_RE = /^word\/(header|footer)\d*\.xml$/
/** A `w:t` holding something other than white space. */
const HAS_TEXT_RE = /<w:t(?:\s[^>]*)?>\s*[^\s<]/
const COMMENT_RE = /<w:comment[\s>]/g
/**
 * `w:jc` values the editor can show. Left / start is its default, and it has no justified
 * alignment (the schema rejects it), so justified text is imported left-aligned.
 */
const TEXT_ALIGN: Record<string, string | undefined> = {
  center: 'center',
  right: 'right',
  end: 'right'
}
const BUILT_IN_HEADING_RE = /^heading [1-9]$/i
const MAX_HEADING_LEVEL = 5

/**
 * Rewrite the parts of a DOCX that mammoth silently drops or mis-reads into constructs it
 * handles, and report what cannot be carried over at all:
 *
 * - `w:fldSimple` (simple fields: captions numbers, AUTHOR, ...) is ignored by mammoth with
 *   its cached result; it becomes the equivalent complex field, which mammoth reads
 * - `w:bdo` / `w:dir` wrappers are ignored with their text; they are unwrapped
 * - hidden text (`w:vanish`, direct or through a style) is emitted as normal text; it is
 *   removed, as it is not part of the printed document
 * - a legacy drop-down form field shows its selected entry only through `w:ddList`; the
 *   entry is added as text
 * - Office Math is ignored; it is flattened to a single line of text
 * - a custom paragraph style with an outline level is a heading in Word but an unknown
 *   style to mammoth; it is renamed to the built-in heading of that level
 * - paragraph numbers exist only as numbering definitions; they are computed and carried
 *   over (see `numbering.ts`)
 * - paragraph alignment and table column widths are dropped; they are carried over as
 *   markers (see `markers.ts`)
 * - text in capitals through `w:caps` is emitted as typed; it is put in capitals, which is
 *   how Word shows and prints it
 * - double strikethrough is dropped; it becomes a single strikethrough
 *
 * Everything else is left byte-for-byte as it was (see `ooxml.ts`).
 *
 * Best effort: a document this cannot process is returned unchanged.
 *
 * @public
 */
export async function preprocessDocx (buffer: Buffer, options: PreprocessDocxOptions = {}): Promise<PreprocessedDocx> {
  try {
    const zip = await JSZip.loadAsync(buffer)
    let changed = false

    const stylesXml = await zip.file(STYLES_PART)?.async('string')
    const styles: Styles = stylesXml !== undefined ? readStyles(stylesXml) : new Map()
    if (stylesXml !== undefined) {
      const renamed = applyEdits(stylesXml, headingStyleRenames(styles))
      if (renamed !== stylesXml) {
        zip.file(STYLES_PART, renamed)
        changed = true
      }
    }
    const numbering = readNumbering(await zip.file(NUMBERING_PART)?.async('string'))

    let hidden = 0
    let formulas = 0
    let headingNumbers = 0
    const expectedText: string[][] = []
    for (const part of CONTENT_PARTS) {
      const file = zip.file(part)
      if (file === null) {
        continue
      }
      const xml = await file.async('string')
      // Paragraph numbers run through the main document only.
      const outcome = transformPart(
        xml,
        styles,
        part === DOCUMENT_PART ? numbering : undefined,
        options.numberedHeadingLevels ?? 0
      )
      hidden += outcome.hidden
      formulas += outcome.formulas
      headingNumbers += outcome.headingNumbers
      expectedText.push(...expectedTextSegments(outcome.xml))
      if (outcome.xml !== xml) {
        zip.file(part, outcome.xml)
        changed = true
      }
    }

    let headersFooters = 0
    for (const file of zip.file(HEADER_FOOTER_RE)) {
      if (HAS_TEXT_RE.test(await file.async('string'))) {
        headersFooters++
      }
    }
    const commentsXml = await zip.file(COMMENTS_PART)?.async('string')
    const comments = commentsXml?.match(COMMENT_RE)?.length ?? 0

    const warnings: DocxImportWarning[] = []
    const warn = (code: DocxImportWarningCode, count: number): void => {
      if (count > 0) {
        warnings.push({ code, count })
      }
    }
    warn('hidden-text', hidden)
    warn('formula', formulas)
    warn('header-footer', headersFooters)
    warn('comments', comments)
    warn('heading-numbers', headingNumbers)

    return {
      buffer: changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buffer,
      warnings,
      expectedText
    }
  } catch (e) {
    console.warn('Failed to preprocess DOCX', e)
    return { buffer, warnings: [] }
  }
}

function transformPart (
  xml: string,
  styles: Styles,
  numbering: NumberingDefinitions | undefined,
  numberedHeadingLevels: number
): { xml: string, hidden: number, formulas: number, headingNumbers: number } {
  const root = parseXml(xml)
  const numbered =
    numbering !== undefined
      ? numberParagraphs(root, styles, numbering, numberedHeadingLevels)
      : { edits: [], headingNumbers: 0 }
  const edits: Edit[] = [...numbered.edits]
  let hidden = 0
  let formulas = 0

  const visit = (el: XmlElement, paragraph: XmlElement | undefined): void => {
    switch (el.name) {
      case 'w:p': {
        paragraph = el
        const pPr = child(el, 'w:pPr')
        const align = TEXT_ALIGN[attr(child(pPr, 'w:jc'), 'w:val') ?? styleProperty(styles, styleOf(el), 'align') ?? '']
        // An empty paragraph is left alone: with a marker in it, it would no longer be empty.
        // Nor is a paragraph removed with tracked changes: it joins the next one.
        if (align !== undefined && findDescendant(el, 'w:t') !== undefined && !isParagraphMarkRemoved(el)) {
          const position = pPr?.end ?? el.openEnd
          edits.push({ start: position, end: position, text: textRun(marker(ALIGN_MARKER, align)) })
        }
        break
      }
      case 'w:tbl':
        edits.push(...columnWidthMarkers(el))
        break
      case 'w:dstrike':
        // Rename the whole element: it may have a closing tag of its own.
        edits.push({
          start: el.start,
          end: el.end,
          text: xml.slice(el.start, el.end).replace(/w:dstrike\b/g, 'w:strike')
        })
        break
      case 'm:oMathPara':
      case 'm:oMath':
        edits.push({ start: el.start, end: el.end, text: textRun(linearMath(xml, el)) })
        formulas++
        return
      case 'w:fldSimple':
        edits.push(...simpleFieldToComplex(el))
        break
      case 'w:bdo':
      case 'w:dir':
        edits.push(...unwrap(el))
        break
      case 'w:r':
        // A hidden run that carries a field character stays: removing it would unbalance the field.
        if (runToggle(el, paragraph, styles, 'vanish') && findDescendant(el, 'w:fldChar') === undefined) {
          edits.push({ start: el.start, end: el.end, text: '' })
          if (HAS_TEXT_RE.test(xml.slice(el.start, el.end))) {
            hidden++
          }
          return
        }
        if (runToggle(el, paragraph, styles, 'caps')) {
          for (const t of el.children) {
            if (t.name === 'w:t' && t.closeStart > t.openEnd) {
              const upper = escapeXml(decodeEntities(xml.slice(t.openEnd, t.closeStart)).toUpperCase())
              edits.push({ start: t.openEnd, end: t.closeStart, text: upper })
            }
          }
        }
        break
      case 'w:fldChar': {
        const selected = selectedDropDownEntry(el)
        if (selected !== undefined) {
          edits.push(selected)
        }
        break
      }
    }
    for (const child of el.children) {
      visit(child, paragraph)
    }
  }
  visit(root, undefined)

  return { xml: applyEdits(xml, edits), hidden, formulas, headingNumbers: numbered.headingNumbers }
}

/**
 * Rename paragraph styles that carry an outline level (their own or inherited) to the
 * built-in heading name of that level, which is what mammoth maps to h1..h6.
 */
function headingStyleRenames (styles: Styles): Edit[] {
  const edits: Edit[] = []
  for (const [id, style] of styles) {
    const level = style.paragraph ? styleProperty(styles, id, 'outlineLevel') : undefined
    const el = style.nameElement
    if (
      level === undefined ||
      level > MAX_HEADING_LEVEL ||
      el === undefined ||
      BUILT_IN_HEADING_RE.test(style.name ?? '')
    ) {
      continue
    }
    edits.push({ start: el.start, end: el.end, text: `<w:name w:val="heading ${level + 1}"/>` })
  }
  return edits
}

function unwrap (el: XmlElement): Edit[] {
  if (isSelfClosing(el)) {
    return [{ start: el.start, end: el.end, text: '' }]
  }
  return [
    { start: el.start, end: el.openEnd, text: '' },
    { start: el.closeStart, end: el.end, text: '' }
  ]
}

function fieldChar (type: string): string {
  return `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
}

/**
 * `<w:fldSimple w:instr="X">result</w:fldSimple>` is, by definition, the short form of
 * begin / instruction X / separate / result / end.
 */
function simpleFieldToComplex (el: XmlElement): Edit[] {
  const instruction = attr(el, 'w:instr') ?? ''
  const head =
    fieldChar('begin') +
    `<w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r>` +
    fieldChar('separate')
  if (isSelfClosing(el)) {
    return [{ start: el.start, end: el.end, text: head + fieldChar('end') }]
  }
  return [
    { start: el.start, end: el.openEnd, text: head },
    { start: el.closeStart, end: el.end, text: fieldChar('end') }
  ]
}

// ---------------------------------------------------------------- hidden text

/** Direct run formatting wins over the character style, which wins over the paragraph style. */
function runToggle (
  run: XmlElement,
  paragraph: XmlElement | undefined,
  styles: Styles,
  property: 'vanish' | 'caps'
): boolean {
  const rPr = child(run, 'w:rPr')
  return (
    toggle(child(rPr, `w:${property}`)) ??
    styleProperty(styles, attr(child(rPr, 'w:rStyle'), 'w:val'), property) ??
    styleProperty(styles, styleOf(paragraph), property) ??
    false
  )
}

const TWIPS_PER_PX = 15

/**
 * A marker with the column widths (px) in every cell of a table, taken from the table grid,
 * or from the cell's own width when the grid does not give it.
 */
function columnWidthMarkers (table: XmlElement): Edit[] {
  const grid = (child(table, 'w:tblGrid')?.children ?? [])
    .filter((c) => c.name === 'w:gridCol')
    .map((c) => intAttr(c, 'w:w'))
  const edits: Edit[] = []
  for (const row of table.children) {
    if (row.name !== 'w:tr') {
      continue
    }
    let column = intAttr(child(child(row, 'w:trPr'), 'w:gridBefore')) ?? 0
    for (const cell of row.children) {
      if (cell.name !== 'w:tc') {
        continue
      }
      const tcPr = child(cell, 'w:tcPr')
      const span = Math.max(intAttr(child(tcPr, 'w:gridSpan')) ?? 1, 1)
      let twips = grid.slice(column, column + span)
      column += span
      if (twips.length !== span || twips.some((width) => width === undefined || width <= 0)) {
        const tcW = child(tcPr, 'w:tcW')
        const own = (attr(tcW, 'w:type') ?? 'dxa') === 'dxa' ? intAttr(tcW, 'w:w') : undefined
        twips = own !== undefined && own > 0 ? new Array<number>(span).fill(own / span) : []
      }
      const widths = twips.map((width) => Math.round((width ?? 0) / TWIPS_PER_PX))
      // The marker goes into the first paragraph with text, so that it adds no paragraph.
      const paragraphs = cell.children.filter((c) => c.name === 'w:p' && !isSelfClosing(c))
      const target = paragraphs.find((c) => findDescendant(c, 'w:t') !== undefined) ?? paragraphs[0]
      if (widths.length === 0 || widths.some((width) => width <= 0) || target === undefined) {
        continue
      }
      const position = child(target, 'w:pPr')?.end ?? target.openEnd
      edits.push({ start: position, end: position, text: textRun(marker(COLUMN_WIDTH_MARKER, widths.join(','))) })
    }
  }
  return edits
}

function styleOf (paragraph: XmlElement | undefined): string | undefined {
  return attr(child(child(paragraph, 'w:pPr'), 'w:pStyle'), 'w:val')
}

// ---------------------------------------------------------------- form fields

/**
 * A legacy drop-down form field has no result run: Word renders the `w:listEntry` selected
 * by `w:result`. Emit that entry as text right after the field.
 */
function selectedDropDownEntry (fldChar: XmlElement): Edit | undefined {
  if (attr(fldChar, 'w:fldCharType') !== 'begin') {
    return undefined
  }
  const list = findDescendant(fldChar, 'w:ddList')
  const run = fldChar.parent
  const container = run?.parent
  if (list === undefined || run === undefined || container === undefined) {
    return undefined
  }
  const entries = list.children.filter((c) => c.name === 'w:listEntry').map((c) => attr(c, 'w:val') ?? '')
  const index = parseInt(attr(child(list, 'w:result'), 'w:val') ?? attr(child(list, 'w:default'), 'w:val') ?? '0', 10)
  const value = entries[Number.isNaN(index) ? 0 : index]
  if (value === undefined || value === '') {
    return undefined
  }

  // Place the text after the matching "end" field character; fields can nest.
  let position = run.end
  let depth = 1
  const siblings = container.children
  for (let i = siblings.indexOf(run) + 1; i < siblings.length && depth > 0; i++) {
    for (const c of siblings[i].children) {
      if (c.name !== 'w:fldChar') {
        continue
      }
      const type = attr(c, 'w:fldCharType')
      depth += type === 'begin' ? 1 : type === 'end' ? -1 : 0
      if (depth === 0) {
        position = siblings[i].end
        break
      }
    }
  }
  return { start: position, end: position, text: textRun(value) }
}

// ---------------------------------------------------------------- Office Math

const SIMPLE_OPERAND_RE = /^[\p{L}\p{N}.,]*$/u

/** Parenthesise an operand unless it is a single name or number. */
function operand (text: string): string {
  return SIMPLE_OPERAND_RE.test(text) ? text : `(${text})`
}

/**
 * One-line rendition of an equation: fractions as `a/b`, scripts as `x^2` / `x_i`, roots as
 * `√(x)`. The text stays XML-escaped, as it is spliced back into the document.
 */
function linearMath (xml: string, el: XmlElement): string {
  const part = (name: string): string => {
    const found = child(el, name)
    return found === undefined ? '' : linearMath(xml, found)
  }
  const all = (separator = ''): string => el.children.map((c) => linearMath(xml, c)).join(separator)

  if (el.name.endsWith('Pr')) {
    return ''
  }
  switch (el.name) {
    case 'm:t':
      return xml.slice(el.openEnd, el.closeStart)
    case 'm:oMathPara':
      return el.children
        .filter((c) => c.name === 'm:oMath')
        .map((c) => linearMath(xml, c))
        .join(' ')
    case 'm:f':
      return `${operand(part('m:num'))}/${operand(part('m:den'))}`
    case 'm:sSup':
      return `${operand(part('m:e'))}^${operand(part('m:sup'))}`
    case 'm:sSub':
      return `${operand(part('m:e'))}_${operand(part('m:sub'))}`
    case 'm:sSubSup':
      return `${operand(part('m:e'))}_${operand(part('m:sub'))}^${operand(part('m:sup'))}`
    case 'm:rad': {
      const degree = part('m:deg')
      return `${degree !== '' ? operand(degree) : ''}√(${part('m:e')})`
    }
    case 'm:func':
      return `${part('m:fName')}(${part('m:e')})`
    case 'm:nary': {
      const pr = child(el, 'm:naryPr')
      const sub = part('m:sub')
      const sup = part('m:sup')
      const symbol = attr(child(pr, 'm:chr'), 'm:val') ?? '∫'
      return `${symbol}${sub !== '' ? `_${operand(sub)}` : ''}${sup !== '' ? `^${operand(sup)}` : ''} ${part('m:e')}`
    }
    case 'm:d': {
      const pr = child(el, 'm:dPr')
      const open = attr(child(pr, 'm:begChr'), 'm:val') ?? '('
      const close = attr(child(pr, 'm:endChr'), 'm:val') ?? ')'
      const separator = attr(child(pr, 'm:sepChr'), 'm:val') ?? '|'
      const items = el.children.filter((c) => c.name === 'm:e').map((c) => linearMath(xml, c))
      return `${open}${items.join(separator)}${close}`
    }
    default:
      return all()
  }
}
