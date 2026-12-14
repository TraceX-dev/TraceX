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

// Minimal tooling to edit the XML parts of a DOCX in place: the source is scanned into a
// tree of element positions, changes are expressed as text edits, and everything that is
// not edited stays byte-for-byte as it was (nothing is parsed and re-serialised).
// Element prefixes are the conventional `w:` / `m:` ones, which is what Word, LibreOffice
// and Google Docs write.

const TAG_NAME_RE = /^<\/?([^\s/>]+)/
const MAX_STYLE_DEPTH = 20

export interface XmlElement {
  name: string
  /** Raw opening tag, attributes included. */
  tag: string
  start: number
  openEnd: number
  closeStart: number
  end: number
  children: XmlElement[]
  parent?: XmlElement
}

export interface Edit {
  start: number
  end: number
  text: string
}

export function parseXml (xml: string): XmlElement {
  const root: XmlElement = {
    name: '',
    tag: '',
    start: 0,
    openEnd: 0,
    closeStart: xml.length,
    end: xml.length,
    children: []
  }
  const stack: XmlElement[] = [root]
  for (let start = xml.indexOf('<'); start !== -1;) {
    let end: number
    if (xml.startsWith('<!--', start)) {
      end = after(xml, '-->', start + 4)
    } else if (xml.startsWith('<![CDATA[', start)) {
      end = after(xml, ']]>', start + 9)
    } else if (xml.startsWith('<?', start)) {
      end = after(xml, '?>', start + 2)
    } else if (xml.startsWith('<!', start)) {
      end = after(xml, '>', start + 2)
    } else {
      end = tagEnd(xml, start)
      const tag = xml.slice(start, end)
      const name = TAG_NAME_RE.exec(tag)?.[1] ?? ''
      if (tag.startsWith('</')) {
        const open = stack.pop()
        if (open === undefined || open.name !== name || stack.length === 0) {
          throw new Error(`Unbalanced closing tag </${name}>`)
        }
        open.closeStart = start
        open.end = end
      } else {
        const parent = stack[stack.length - 1]
        const el: XmlElement = { name, tag, start, openEnd: end, closeStart: end, end, children: [], parent }
        parent.children.push(el)
        if (!tag.endsWith('/>')) {
          stack.push(el)
        }
      }
    }
    start = xml.indexOf('<', end)
  }
  if (stack.length !== 1) {
    throw new Error(`Unclosed element <${stack[stack.length - 1].name}>`)
  }
  return root
}

function after (xml: string, marker: string, from: number): number {
  const index = xml.indexOf(marker, from)
  if (index === -1) {
    throw new Error(`Missing "${marker}"`)
  }
  return index + marker.length
}

/** End of the tag starting at `start`; a ">" inside a quoted attribute value does not end it. */
function tagEnd (xml: string, start: number): number {
  let quote = ''
  for (let i = start + 1; i < xml.length; i++) {
    const ch = xml[i]
    if (quote !== '') {
      if (ch === quote) {
        quote = ''
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i + 1
    }
  }
  throw new Error('Unterminated tag')
}

/** Edits are applied in document order; an edit inside an already replaced range is dropped. */
export function applyEdits (xml: string, edits: Edit[]): string {
  if (edits.length === 0) {
    return xml
  }
  const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
  let out = ''
  let cursor = 0
  for (const edit of ordered) {
    if (edit.start < cursor) {
      continue
    }
    out += xml.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return out + xml.slice(cursor)
}

const attrRegExps = new Map<string, RegExp>()

/** Raw (still XML-escaped) value of an attribute. */
export function attr (el: XmlElement | undefined, name: string): string | undefined {
  if (el === undefined) {
    return undefined
  }
  let re = attrRegExps.get(name)
  if (re === undefined) {
    re = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    attrRegExps.set(name, re)
  }
  const m = re.exec(el.tag)
  return m === null ? undefined : (m[1] ?? m[2])
}

export function intAttr (el: XmlElement | undefined, name = 'w:val'): number | undefined {
  const value = parseInt(attr(el, name) ?? '', 10)
  return Number.isNaN(value) ? undefined : value
}

export function child (el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c) => c.name === name)
}

export function findDescendant (el: XmlElement, name: string): XmlElement | undefined {
  for (const c of el.children) {
    const found = c.name === name ? c : findDescendant(c, name)
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

/** Value of an on/off property such as `w:vanish`: present without `w:val` means on. */
export function toggle (el: XmlElement | undefined): boolean | undefined {
  if (el === undefined) {
    return undefined
  }
  const value = attr(el, 'w:val')
  return !(value === '0' || value === 'false' || value === 'off')
}

/**
 * Whether the mark of a paragraph is deleted or moved away with tracked changes. Such a
 * paragraph does not exist in the final document: its remaining content joins the next
 * paragraph, which keeps its own properties (numbering, alignment).
 */
export function isParagraphMarkRemoved (paragraph: XmlElement): boolean {
  const markRPr = child(child(paragraph, 'w:pPr'), 'w:rPr')
  return child(markRPr, 'w:del') !== undefined || child(markRPr, 'w:moveFrom') !== undefined
}

/** Whether a table row is deleted with tracked changes. */
export function isRowDeleted (row: XmlElement): boolean {
  return child(child(row, 'w:trPr'), 'w:del') !== undefined
}

export function isSelfClosing (el: XmlElement): boolean {
  return el.openEnd === el.end
}

/** A run holding `escapedText`, which must already be XML-escaped. */
export function textRun (escapedText: string): string {
  return `<w:r><w:t xml:space="preserve">${escapedText}</w:t></w:r>`
}

// ---------------------------------------------------------------- text

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const ESCAPED: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

export function decodeEntities (text: string): string {
  return text.replace(ENTITY_RE, (_, entity: string) => {
    if (entity.startsWith('#x')) {
      return String.fromCodePoint(parseInt(entity.slice(2), 16))
    }
    if (entity.startsWith('#')) {
      return String.fromCodePoint(parseInt(entity.slice(1), 10))
    }
    return NAMED_ENTITIES[entity]
  })
}

/** Escape element text. */
export function escapeXml (text: string): string {
  return text.replace(/[&<>]/g, (ch) => ESCAPED[ch])
}

// ---------------------------------------------------------------- markers

// mammoth carries text and little else. What it has no notion of (a paragraph number, an
// alignment) travels through it as a marker: a short piece of text put at the start of the
// paragraph before the conversion, read back from the markup after it and removed.
// The delimiters are private-use characters, which do not occur in documents.

/** Matches every marker; group 1 is its kind, group 2 its value. */
export const MARKER_RE = /\uE000TX([A-Z]+):([^\uE000\uE001]*)\uE001/g

export function marker (kind: string, value: string): string {
  return `\uE000TX${kind}:${value}\uE001`
}

// ---------------------------------------------------------------- styles

export interface StyleInfo {
  /** The `w:name` element, kept to rename the style. */
  nameElement?: XmlElement
  name?: string
  paragraph: boolean
  basedOn?: string
  vanish?: boolean
  caps?: boolean
  /** Paragraph alignment (`w:jc`). */
  align?: string
  outlineLevel?: number
  numId?: string
  numLevel?: number
}

export type Styles = Map<string, StyleInfo>

export function readStyles (xml: string): Styles {
  const styles: Styles = new Map()
  const collect = (el: XmlElement): void => {
    if (el.name !== 'w:style') {
      el.children.forEach(collect)
      return
    }
    const id = attr(el, 'w:styleId')
    if (id === undefined) {
      return
    }
    const pPr = child(el, 'w:pPr')
    const rPr = child(el, 'w:rPr')
    const numPr = child(pPr, 'w:numPr')
    const nameElement = child(el, 'w:name')
    styles.set(id, {
      nameElement,
      name: attr(nameElement, 'w:val'),
      paragraph: attr(el, 'w:type') === 'paragraph',
      basedOn: attr(child(el, 'w:basedOn'), 'w:val'),
      vanish: toggle(child(rPr, 'w:vanish')),
      caps: toggle(child(rPr, 'w:caps')),
      align: attr(child(pPr, 'w:jc'), 'w:val'),
      outlineLevel: intAttr(child(pPr, 'w:outlineLvl')),
      numId: attr(child(numPr, 'w:numId'), 'w:val'),
      numLevel: intAttr(child(numPr, 'w:ilvl'))
    })
  }
  collect(parseXml(xml))
  return styles
}

/** First defined value of a property along the `w:basedOn` chain of a style. */
export function styleProperty<K extends keyof StyleInfo> (
  styles: Styles,
  id: string | undefined,
  key: K
): StyleInfo[K] | undefined {
  for (let depth = 0; id !== undefined && depth < MAX_STYLE_DEPTH; depth++) {
    const style = styles.get(id)
    if (style === undefined) {
      return undefined
    }
    if (style[key] !== undefined) {
      return style[key]
    }
    id = style.basedOn
  }
  return undefined
}
