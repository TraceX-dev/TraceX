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

import { EmojiNode } from '../emoji'

function kindAttribute (): any {
  const attrs = (EmojiNode.config.addAttributes as any).call({ options: {} })
  return attrs.kind
}

function element (attrs: Record<string, string>): HTMLElement {
  return { getAttribute: (name: string) => attrs[name] ?? null } as any
}

describe('emoji kind', () => {
  it('parses known kinds', () => {
    expect(kindAttribute().parseHTML(element({ kind: 'image' }))).toBe('image')
    expect(kindAttribute().parseHTML(element({ kind: 'unicode' }))).toBe('unicode')
  })

  it('falls back to unicode for unknown or missing kinds', () => {
    expect(kindAttribute().parseHTML(element({ kind: 'sticker' }))).toBe('unicode')
    expect(kindAttribute().parseHTML(element({}))).toBe('unicode')
  })

  it('keeps the schema validation strict', () => {
    expect(() => kindAttribute().validate('sticker')).toThrow(RangeError)
  })
})
