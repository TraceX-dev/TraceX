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

import { jsonToMarkup, type MarkupNode, MarkupNodeType } from '@hcengineering/text'

import { toSingleLineMarkup } from '../preview'

const text = (value: string): MarkupNode => ({ type: MarkupNodeType.text, text: value })
const block = (type: MarkupNodeType, ...content: MarkupNode[]): MarkupNode => ({ type, content })
const doc = (...content: MarkupNode[]): string => jsonToMarkup(block(MarkupNodeType.doc, ...content))

function inline (markup: string): MarkupNode[] {
  const result = toSingleLineMarkup(markup)
  expect(result.type).toBe(MarkupNodeType.doc)
  expect(result.content).toHaveLength(1)
  expect(result.content?.[0].type).toBe(MarkupNodeType.paragraph)
  return result.content?.[0].content ?? []
}

const plain = (nodes: MarkupNode[]): string => nodes.map((it) => it.text ?? `<${it.type}>`).join('')

describe('toSingleLineMarkup', () => {
  it('joins blocks with spaces', () => {
    const markup = doc(
      block(MarkupNodeType.paragraph, text('Can someone help?')),
      block(MarkupNodeType.paragraph, text('Stack trace:')),
      block(MarkupNodeType.code_block, text('line 1'))
    )
    expect(plain(inline(markup))).toBe('Can someone help? Stack trace: line 1')
  })

  it('keeps inline nodes of a paragraph together', () => {
    const mention: MarkupNode = { type: MarkupNodeType.reference, attrs: { id: 'person', label: 'Test user' } }
    const markup = doc(block(MarkupNodeType.paragraph, mention, text(' check this')))
    expect(inline(markup)).toEqual([mention, text(' check this')])
  })

  it('turns line breaks and list items into spaces', () => {
    const markup = doc(
      block(MarkupNodeType.paragraph, text('a'), { type: MarkupNodeType.hard_break }, text('b')),
      block(
        MarkupNodeType.bullet_list,
        block(MarkupNodeType.list_item, block(MarkupNodeType.paragraph, text('c'))),
        block(MarkupNodeType.list_item, block(MarkupNodeType.paragraph, text('d')))
      )
    )
    expect(plain(inline(markup))).toBe('a b c d')
  })

  it('skips blocks without text', () => {
    const markup = doc({ type: MarkupNodeType.image }, block(MarkupNodeType.paragraph, text('caption')))
    expect(plain(inline(markup))).toBe('caption')
  })
})
