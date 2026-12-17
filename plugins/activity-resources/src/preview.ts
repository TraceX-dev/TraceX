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

import { type Markup } from '@hcengineering/core'
import { type MarkupNode, MarkupNodeType, markupToJSON } from '@hcengineering/text'

const inlineNodes = new Set<MarkupNodeType>([MarkupNodeType.text, MarkupNodeType.reference, MarkupNodeType.emoji])

/**
 * Message markup as one paragraph for a one-line preview: blocks and line breaks are joined with spaces,
 * so the preview is not cut at the end of the first block. Inline content (marks, mentions, emojis) is
 * kept; blocks without text (images, rules, embeds) are skipped.
 * @public
 */
export function toSingleLineMarkup (markup: Markup): MarkupNode {
  const inline: MarkupNode[] = []
  let needSpace = false

  const visit = (node: MarkupNode): void => {
    if (inlineNodes.has(node.type)) {
      if (needSpace && inline.length > 0) inline.push({ type: MarkupNodeType.text, text: ' ' })
      needSpace = false
      inline.push(node)
      return
    }
    // Every other node is a line break or a container starting a new line.
    if (node.type !== MarkupNodeType.doc) needSpace = true
    for (const child of node.content ?? []) visit(child)
    if (node.type !== MarkupNodeType.doc) needSpace = true
  }
  visit(markupToJSON(markup))

  return { type: MarkupNodeType.doc, content: [{ type: MarkupNodeType.paragraph, content: inline }] }
}
