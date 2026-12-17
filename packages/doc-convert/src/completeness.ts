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

import { type MarkupNode, MarkupNodeType } from '@hcengineering/text-core'
import { decodeEntities, MARKER_RE, parseXml, type XmlElement } from './ooxml'

// Completeness check of an import: every piece of text the DOCX holds must be found in the
// markup the conversion produced. The expected text is read straight from the XML, without
// going through the converter, so a construct the converter does not know and drops with
// its text is reported instead of vanishing silently.
//
// The text is compared in segments: the consecutive `w:t` of a paragraph, cut wherever
// the converter legitimately puts something else in between (a symbol, a note reference,
// a drawing). White space is ignored on both sides, as converters are free to change it.
// A segment keeps its individual `w:t` pieces, to narrow down what exactly is missing.

/** Content that is not part of the displayed text, or that repeats it. */
const SKIPPED = new Set(['mc:Fallback', 'w:moveFrom', 'w:del'])
/** Elements the converter renders as text of its own, or around which it may move text. */
const SEGMENT_BREAKS = new Set([
  'w:p',
  'w:sym',
  'w:noBreakHyphen',
  'w:softHyphen',
  'w:footnoteReference',
  'w:endnoteReference',
  'w:drawing',
  'w:pict',
  'w:object'
])

const WHITE_SPACE_RE = /\s+/g

/** Comparison form: composed characters, no white space. */
function comparable (text: string): string {
  return text.normalize('NFC').replace(WHITE_SPACE_RE, '')
}

/**
 * Text segments of a WordprocessingML part (document, footnotes, endnotes), in document order.
 * Deleted text and field instructions are not `w:t` and are therefore left out; the old
 * position of a tracked move and text-box fallbacks are skipped explicitly.
 */
export function expectedTextSegments (xml: string): string[][] {
  const segments: string[][] = []
  let current: string[] = []
  const flush = (): void => {
    if (current.length > 0) {
      segments.push(current)
    }
    current = []
  }
  const visit = (el: XmlElement): void => {
    if (SKIPPED.has(el.name)) {
      return
    }
    if (el.name === 'w:t') {
      const piece = decodeEntities(xml.slice(el.openEnd, el.closeStart)).replace(MARKER_RE, '')
      if (piece.trim() !== '') {
        current.push(piece)
      }
      return
    }
    const breaks = SEGMENT_BREAKS.has(el.name)
    if (breaks) {
      flush()
    }
    el.children.forEach(visit)
    if (breaks) {
      flush()
    }
  }
  visit(parseXml(xml))
  flush()
  return segments
}

function markupText (node: MarkupNode): string {
  if (node.type === MarkupNodeType.text) {
    return node.text ?? ''
  }
  return (node.content ?? []).map(markupText).join('')
}

/**
 * Text that cannot be found in the markup. Each segment is first looked for after the
 * previous one, then anywhere (notes and text boxes are legitimately moved), so text is
 * reported only when it is really absent. For an absent segment, the pieces that are
 * absent on their own are reported; when the pieces are too small to tell, the whole
 * segment is.
 */
export function findMissingText (segments: string[][], markup: MarkupNode): string[] {
  const actual = comparable(markupText(markup))
  const missing: string[] = []
  let cursor = 0
  for (const pieces of segments) {
    const key = comparable(pieces.join(''))
    if (key === '') {
      continue
    }
    const index = actual.indexOf(key, cursor)
    if (index !== -1) {
      cursor = index + key.length
    } else if (!actual.includes(key)) {
      const absent = pieces.filter((piece) => !actual.includes(comparable(piece)))
      missing.push(...(absent.length > 0 ? absent : [pieces.join('')]).map((text) => text.trim()))
    }
  }
  return missing
}
