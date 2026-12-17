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

import { type AttrValue, type MarkupNode, MarkupNodeType } from '@hcengineering/text-core'
import { NUMBER_MARKER } from './numbering'
import { MARKER_RE } from './ooxml'

/** Marker of an aligned paragraph; its value is the `textAlign` to set. */
export const ALIGN_MARKER = 'ALIGN'
/** Marker of a table cell; its value is the width in px of each column it spans, comma-separated. */
export const COLUMN_WIDTH_MARKER = 'COLW'

const TEXT_ALIGN = new Set(['center', 'right'])
const LIST_TYPE_RE = /^(\d+):([aAiI1])$/
const CELLS = new Set<string>([MarkupNodeType.table_cell, MarkupNodeType.table_header])
const BLOCKS_WITH_ALIGNMENT = new Set<string>([MarkupNodeType.paragraph, MarkupNodeType.heading])

/** Value of the first marker of a kind among the direct text children of a block. */
function ownMarker (block: MarkupNode | undefined, kind: string): string | undefined {
  for (const c of block?.content ?? []) {
    if (c.type !== MarkupNodeType.text) {
      continue
    }
    for (const m of (c.text ?? '').matchAll(MARKER_RE)) {
      if (m[1] === kind) {
        return m[2]
      }
    }
  }
  return undefined
}

/** Value of the first marker of a kind inside a cell, nested tables excluded. */
function cellMarker (node: MarkupNode, kind: string): string | undefined {
  const own = ownMarker(node, kind)
  if (own !== undefined) {
    return own
  }
  for (const c of node.content ?? []) {
    const found = c.type !== MarkupNodeType.table ? cellMarker(c, kind) : undefined
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

/**
 * Turn the markers put in the document before the conversion into attributes, and remove them:
 * - the first item of an ordered list gives the list its `start` and, for a top-level list,
 *   its `type` (nested lists are styled by depth in the editor)
 * - a paragraph or heading gets its `textAlign`
 * - a table cell gets its `colwidth`
 */
export function applyMarkers (node: MarkupNode, nested = false): MarkupNode {
  if (node.type === MarkupNodeType.text) {
    return node.text?.includes('\uE000') === true ? { ...node, text: node.text.replace(MARKER_RE, '') } : node
  }
  if (node.content === undefined) {
    return node
  }
  let attrs = node.attrs
  const ordered = node.type === MarkupNodeType.ordered_list
  if (ordered) {
    const firstParagraph = node.content[0]?.content?.[0]
    const m = LIST_TYPE_RE.exec(
      (firstParagraph?.type === MarkupNodeType.paragraph ? ownMarker(firstParagraph, NUMBER_MARKER) : undefined) ?? ''
    )
    if (m !== null) {
      const start = parseInt(m[1], 10)
      attrs = { ...attrs, ...(start !== 1 ? { start } : {}), ...(!nested && m[2] !== '1' ? { type: m[2] } : {}) }
    }
  } else if (CELLS.has(node.type)) {
    const widths = (cellMarker(node, COLUMN_WIDTH_MARKER) ?? '').split(',').map((width) => parseInt(width, 10))
    if (widths.every((width) => width > 0)) {
      // The editor stores one width per spanned column; the markup attribute type has no arrays.
      attrs = { ...attrs, colwidth: widths as unknown as AttrValue }
    }
  } else if (BLOCKS_WITH_ALIGNMENT.has(node.type)) {
    const align = ownMarker(node, ALIGN_MARKER)
    if (align !== undefined && TEXT_ALIGN.has(align)) {
      attrs = { ...attrs, textAlign: align }
    }
  }
  const content = node.content
    .map((c) => applyMarkers(c, nested || ordered))
    .filter((c) => c.type !== MarkupNodeType.text || (c.text !== undefined && c.text !== ''))
  return attrs !== undefined ? { ...node, attrs, content } : { ...node, content }
}
