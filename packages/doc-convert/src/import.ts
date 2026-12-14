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

import { type MarkupNode } from '@hcengineering/text-core'
import { htmlToMarkup } from '@hcengineering/text-html'
import { conformToSchema } from './normalize'
import { findMissingText } from './completeness'
import { applyMarkers } from './markers'
import { type DocxImportWarning, preprocessDocx, type PreprocessDocxOptions } from './preprocess'
import { applyDocxCellFills, extractDocxCellFills } from './word-utils'
import mammoth from 'mammoth'

/** @public */
export type DocxToMarkupOptions = PreprocessDocxOptions

/** @public */
export interface DocxToMarkupResult {
  /** Converted document content as a Huly Markup node tree. */
  markup: MarkupNode
  /** Intermediate HTML produced by mammoth (useful for debugging/diagnostics). */
  html: string
  /** Non-fatal messages emitted by mammoth (unsupported styles, etc.). */
  messages: string[]
  /** Content that was left out or degraded, to be shown to the user before the import is applied. */
  warnings: DocxImportWarning[]
}

/**
 * Convert a .docx document into collaborator Markup.
 *
 * Pure transformation: no storage, network or workspace access.
 * Images arrive as inline data: URIs in the resulting markup — extraction into
 * attachments is a host concern (see pod-export / import flow), not this package.
 *
 * @public
 */
export async function docxToMarkup (buffer: Buffer, options: DocxToMarkupOptions = {}): Promise<DocxToMarkupResult> {
  const prepared = await preprocessDocx(buffer, options)
  const [result, cellFills] = await Promise.all([
    mammoth.convertToHtml({ buffer: prepared.buffer }, { styleMap: STYLE_MAP }),
    extractDocxCellFills(prepared.buffer)
  ])
  const html = replaceCheckboxes(result.value)
  const markup = applyMarkers(applyDocxCellFills(conformToSchema(htmlToMarkup(html)), cellFills))
  const messages = result.messages.map((m) => m.message)
  return {
    markup,
    html,
    messages,
    warnings: [...completeness(prepared.expectedText, markup), ...prepared.warnings, ...unsupportedElements(messages)]
  }
}

const MAX_EXCERPTS = 5
const MAX_EXCERPT_LENGTH = 60

/**
 * Independent check that no text of the file is absent from the result. It comes first in
 * the list: it is the one warning that means content was lost without a known reason.
 */
function completeness (expectedText: string[][] | undefined, markup: MarkupNode): DocxImportWarning[] {
  if (expectedText === undefined) {
    return [{ code: 'unverified', count: 1 }]
  }
  const missing = findMissingText(expectedText, markup)
  if (missing.length === 0) {
    return []
  }
  const excerpt = (text: string): string =>
    text.length > MAX_EXCERPT_LENGTH ? `${text.slice(0, MAX_EXCERPT_LENGTH)}…` : text
  return [{ code: 'missing-text', count: missing.length, details: missing.slice(0, MAX_EXCERPTS).map(excerpt) }]
}

const IGNORED_ELEMENT_RE = /^An unrecognised element was ignored: (.+)$/

/** Elements mammoth skipped together with their content: the one kind of message that means lost text. */
function unsupportedElements (messages: string[]): DocxImportWarning[] {
  const names = new Set<string>()
  for (const message of messages) {
    const m = IGNORED_ELEMENT_RE.exec(message)
    if (m !== null) {
      names.add(m[1])
    }
  }
  return names.size > 0 ? [{ code: 'unsupported', count: names.size, details: [...names] }] : []
}

/** mammoth ignores underline unless told how to render it. */
const STYLE_MAP = ['u => u']

const CHECKBOX_RE = /<input\b[^>]*\btype=["']?checkbox["']?[^>]*>/gi

/**
 * mammoth renders checkbox content controls / form fields as `<input type="checkbox">`, which
 * has no markup counterpart; replace them with the ballot box characters Word itself uses.
 */
function replaceCheckboxes (html: string): string {
  return html.replace(CHECKBOX_RE, (tag) => (/\bchecked\b/i.test(tag) ? '☒' : '☐'))
}
