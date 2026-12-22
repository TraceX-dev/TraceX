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

import type { MarkupNode } from '@hcengineering/text-core'
import { Schema } from '@tiptap/pm/model'
import {
  checkAttribute,
  describeAttrFix,
  findAttrIssues,
  repairedAttrs,
  sanitizeMarkupJSON,
  summarizeAttrFixes,
  validatedAttrSpecs
} from '../sanitize'
import { generateHTML, getDefaultSchema, jsonToPmNode } from '../utils'
import { defaultExtensions } from '../../extensions'
import { enumValidator } from '../../nodes/utils'

const schema = getDefaultSchema()

// An attribute without a default cannot be repaired.
const requiredIdSchema = new Schema({
  nodes: {
    doc: { content: 'block*' },
    paragraph: { group: 'block', content: 'text*', attrs: { id: { validate: 'string' } } },
    text: {}
  }
})

function cell (attrs: Record<string, unknown>, text = 'cell'): any {
  return { type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

function table (...cells: any[]): any {
  return { type: 'table', content: [{ type: 'tableRow', content: cells }] }
}

function doc (...content: any[]): MarkupNode {
  return { type: 'doc', content } as any
}

describe('checkAttribute', () => {
  const align = { default: null, validate: enumValidator(['left', 'center', 'right'], true, { end: 'right' }) }

  it('accepts valid values', () => {
    expect(checkAttribute(align, 'left')).toEqual({ valid: true })
    expect(checkAttribute(align, null)).toEqual({ valid: true })
    expect(checkAttribute({ default: null }, 'anything')).toEqual({ valid: true })
  })

  it('maps other spellings and aliases of enum values', () => {
    expect(checkAttribute(align, 'Center')).toEqual({ valid: false, resolved: true, to: 'center' })
    expect(checkAttribute(align, 'end')).toEqual({ valid: false, resolved: true, to: 'right' })
  })

  it('falls back to the default for unknown enum values', () => {
    expect(checkAttribute(align, 'bogus')).toEqual({ valid: false, resolved: true, to: null })
    expect(checkAttribute(align, 3)).toEqual({ valid: false, resolved: true, to: null })
  })

  it('cannot resolve an enum without a valid default', () => {
    expect(checkAttribute({ validate: enumValidator(['a', 'b']) }, 'c')).toEqual({ valid: false, resolved: false })
    expect(checkAttribute({ default: null, validate: enumValidator(['a', 'b']) }, 'c')).toEqual({
      valid: false,
      resolved: false
    })
  })

  it('applies string validators the way ProseMirror does', () => {
    expect(checkAttribute({ default: null, validate: 'string|null' }, null)).toEqual({ valid: true })
    expect(checkAttribute({ default: null, validate: 'string|null' }, 3).valid).toBe(false)
    expect(checkAttribute({ default: false, validate: 'boolean' }, 'true').valid).toBe(false)
  })

  it('only reports type mismatches, never resets them', () => {
    expect(checkAttribute({ default: 'x', validate: 'string' }, 1)).toEqual({ valid: false, resolved: false })
    expect(checkAttribute({ default: false, validate: 'boolean' }, 'true')).toEqual({ valid: false, resolved: false })
    expect(checkAttribute({ default: null, validate: 'string|null' }, 3)).toEqual({ valid: false, resolved: false })
  })
})

describe('validatedAttrSpecs', () => {
  it('keeps only attributes with a validator and drops types without any', () => {
    const specs = validatedAttrSpecs(schema)
    expect(Object.keys(specs.nodes.get('tableCell') ?? {})).toContain('textAlign')
    expect(Object.keys(specs.nodes.get('tableCell') ?? {})).not.toContain('colspan')
    expect(specs.nodes.has('tableRow')).toBe(false)
    expect(specs.marks.has('note')).toBe(true)
    expect(specs.marks.has('bold')).toBe(false)
  })

  it('is computed once per schema', () => {
    expect(validatedAttrSpecs(schema)).toBe(validatedAttrSpecs(schema))
  })
})

describe('findAttrIssues / repairedAttrs', () => {
  const specs = validatedAttrSpecs(schema).nodes.get('tableCell')

  it('lists rejected values and applies only the resolved ones', () => {
    const attrs = { textAlign: 'end', colspan: 2, unknown: 'x' }
    const issues = findAttrIssues(specs, attrs)
    expect(issues).toEqual([{ attr: 'textAlign', from: 'end', resolved: true, to: 'right' }])
    expect(repairedAttrs(attrs, issues)).toEqual({ textAlign: 'right', colspan: 2, unknown: 'x' })
    expect(attrs.textAlign).toBe('end')
  })

  it('reports nothing for valid, missing or unknown input', () => {
    expect(findAttrIssues(specs, { textAlign: 'justify' })).toEqual([])
    expect(findAttrIssues(specs, undefined)).toEqual([])
    expect(findAttrIssues(specs, null)).toEqual([])
    expect(findAttrIssues(undefined, { textAlign: 'bogus' })).toEqual([])
    expect(repairedAttrs({ a: 1 }, [{ attr: 'a', from: 1, resolved: false }])).toBeUndefined()
  })
})

describe('sanitizeMarkupJSON', () => {
  it('leaves valid content untouched and returns the same object', () => {
    const json = doc(table(cell({ textAlign: 'justify' })), { type: 'paragraph', attrs: { textAlign: 'center' } })
    const result = sanitizeMarkupJSON(json, schema)
    expect(result.fixes).toEqual([])
    expect(result.json).toBe(json)
  })

  it('repairs invalid node attributes and reports where they were', () => {
    const json = doc(
      { type: 'paragraph' },
      table(cell({ textAlign: 'start' }), cell({ textAlign: 'end' }), cell({ textAlign: 'justify' }))
    )
    const result = sanitizeMarkupJSON(json, schema)
    expect(result.fixes).toEqual([
      {
        path: 'table[1]/tableRow[0]/tableCell[0]',
        type: 'tableCell',
        mark: false,
        attr: 'textAlign',
        from: 'start',
        to: null,
        resolved: true
      },
      {
        path: 'table[1]/tableRow[0]/tableCell[1]',
        type: 'tableCell',
        mark: false,
        attr: 'textAlign',
        from: 'end',
        to: 'right',
        resolved: true
      }
    ])
    const cells = (result.json as any).content[1].content[0].content
    expect(cells.map((c: any) => c.attrs.textAlign)).toEqual([null, 'right', 'justify'])
    expect(() => {
      jsonToPmNode(result.json, schema).check()
    }).not.toThrow()
  })

  it('repairs mark attributes', () => {
    const json = doc({
      type: 'paragraph',
      content: [{ type: 'text', text: 'noted', marks: [{ type: 'note', attrs: { kind: 'weird', title: null } }] }]
    })
    const result = sanitizeMarkupJSON(json, schema)
    expect(result.fixes).toMatchObject([
      { path: 'paragraph[0]/text[0]', type: 'note', mark: true, attr: 'kind', from: 'weird', to: 'neutral' }
    ])
    expect((result.json as any).content[0].content[0].marks[0].attrs).toEqual({ kind: 'neutral', title: null })
  })

  it('does not modify the input and shares unchanged subtrees', () => {
    const untouched = { type: 'paragraph', content: [{ type: 'text', text: 'keep' }] }
    const json = doc(untouched, table(cell({ textAlign: 'bogus' })))
    const copy = JSON.parse(JSON.stringify(json))
    const result = sanitizeMarkupJSON(json, schema)
    expect(json).toEqual(copy)
    expect((result.json as any).content[0]).toBe(untouched)
  })

  it('ignores node types, marks and attributes unknown to the schema', () => {
    const json = doc(
      { type: 'clientOnlyNode', attrs: { textAlign: 'bogus' } },
      {
        type: 'paragraph',
        attrs: { clientOnlyAttr: 'x' },
        content: [{ type: 'text', text: 't', marks: [{ type: 'clientMark', attrs: { a: 1 } }] }]
      }
    )
    expect(sanitizeMarkupJSON(json, schema).fixes).toEqual([])
  })

  it('reports type mismatches without changing them', () => {
    const json = doc({ type: 'paragraph', content: [{ type: 'emoji', attrs: { emoji: 42, kind: 'sticker' } }] })
    const result = sanitizeMarkupJSON(json, schema)
    expect(result.fixes).toMatchObject([
      { type: 'emoji', attr: 'emoji', from: 42, resolved: false },
      { type: 'emoji', attr: 'kind', from: 'sticker', to: 'unicode', resolved: true }
    ])
    expect((result.json as any).content[0].content[0].attrs).toEqual({ emoji: 42, kind: 'unicode' })
  })

  it('reports values it cannot repair without changing them', () => {
    const json = doc({ type: 'paragraph', attrs: { id: 42 } })
    const result = sanitizeMarkupJSON(json, requiredIdSchema)
    expect(result.fixes).toMatchObject([{ type: 'paragraph', attr: 'id', from: 42, resolved: false }])
    expect(result.fixes[0]).not.toHaveProperty('to')
    expect(result.json).toBe(json)
  })
})

describe('jsonToPmNode / generateHTML with legacy content', () => {
  const legacy = doc(table(cell({ textAlign: 'start' }, 'legacy')))

  it('repairs instead of throwing', () => {
    const node = jsonToPmNode(legacy)
    expect(node.textContent).toBe('legacy')
    expect(() => {
      node.check()
    }).not.toThrow()
    expect(generateHTML(legacy, defaultExtensions)).toContain('legacy')
  })

  it('still throws for content it cannot repair', () => {
    expect(() => jsonToPmNode(doc({ type: 'paragraph', attrs: { id: 42 } }), requiredIdSchema)).toThrow(RangeError)
  })
})

describe('summarizeAttrFixes', () => {
  it('groups fixes by type, attribute and values', () => {
    const json = doc(table(cell({ textAlign: 'start' }), cell({ textAlign: 'start' }), cell({ textAlign: 'end' })))
    expect(summarizeAttrFixes(sanitizeMarkupJSON(json, schema).fixes)).toEqual({
      'tableCell.textAlign: "start" -> null': 2,
      'tableCell.textAlign: "end" -> "right"': 1
    })
  })

  it('describes a single fix the same way', () => {
    const [fix] = sanitizeMarkupJSON(doc(table(cell({ textAlign: 'end' }))), schema).fixes
    expect(describeAttrFix(fix)).toBe('tableCell.textAlign: "end" -> "right"')
  })

  it('truncates long stored values and marks unrepaired ones', () => {
    const json = doc({ type: 'paragraph', content: [{ type: 'emoji', attrs: { emoji: 42, kind: 'x'.repeat(200) } }] })
    const keys = Object.keys(summarizeAttrFixes(sanitizeMarkupJSON(json, schema).fixes))
    expect(keys).toEqual(['emoji.emoji: 42 -> unresolved', `emoji.kind: "${'x'.repeat(39)}… -> "unicode"`])
  })
})
