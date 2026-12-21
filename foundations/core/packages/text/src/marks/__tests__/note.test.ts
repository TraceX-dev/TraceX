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

import { getSchema } from '@tiptap/core'
import { Document } from '@tiptap/extension-document'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Text } from '@tiptap/extension-text'
import { NoteBaseExtension, NoteKind } from '../noteBase'

function kindAttribute (): any {
  const attrs = (NoteBaseExtension.config.addAttributes as any).call({ options: {} })
  return attrs.kind
}

function element (attrs: Record<string, string>): HTMLElement {
  return { getAttribute: (name: string) => attrs[name] ?? null } as any
}

describe('note kind', () => {
  it('parses every known kind', () => {
    for (const kind of Object.values(NoteKind)) {
      expect(kindAttribute().parseHTML(element({ 'data-kind': kind }))).toBe(kind)
    }
  })

  it('falls back to neutral for unknown or missing kinds', () => {
    expect(kindAttribute().parseHTML(element({ 'data-kind': 'weird' }))).toBe(NoteKind.Neutral)
    expect(kindAttribute().parseHTML(element({ 'data-kind': '' }))).toBe(NoteKind.Neutral)
    expect(kindAttribute().parseHTML(element({}))).toBe(NoteKind.Neutral)
  })

  it('still rejects unknown kinds in the schema', () => {
    const schema = getSchema([Document, Paragraph, Text, NoteBaseExtension])
    expect(() => schema.marks.note.create({ kind: NoteKind.Warning })).not.toThrow()
    expect(() => schema.marks.note.create({ kind: 'weird' })).toThrow(RangeError)
  })
})
