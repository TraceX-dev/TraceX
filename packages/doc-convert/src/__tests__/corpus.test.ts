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

// Regression test of the DOCX import against the corpus in `corpus/corpus.ts`.
//
// Every check of every corpus test must pass, except the known losses listed below. A check
// that starts failing is a regression; a known loss that starts passing must be removed from
// the list, so that it is guarded from then on.
//
// To get the full report and the files (corpus DOCX, intermediate HTML, markup):
//   CORPUS_REPORT_DIR=/tmp/corpus npx jest src/__tests__/corpus.test.ts

import { type AttrValue, type MarkupNode } from '@hcengineering/text-core'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { docxToMarkup, type DocxToMarkupResult, markupToDocx } from '..'
import { buildCorpusDocx, corpusTests } from './corpus/corpus'
import {
  analyse,
  type CheckResult,
  describeResult,
  evaluate,
  renderReport,
  summarise,
  type TestSummary
} from './corpus/evaluate'

/** Checks that fail today, by corpus test, with the reason. */
const KNOWN_LOSSES: Record<string, string[]> = {
  // Title is not imported as a heading: a controlled document would number it "1.".
  'DOCX-04': ['Title style stands out from body text'],
  // Font colour, size and family are not imported; Word highlight and shading are not mapped.
  'DOCX-07': ['font colour', 'highlight', 'font size', 'font family', 'run shading'],
  // The editor has no justified alignment.
  'DOCX-09': ['justified alignment'],
  // The editor schema has no paragraph indent or spacing.
  'DOCX-10': ['paragraph indent', 'paragraph spacing'],
  // The editor schema has no page break and no sections.
  'DOCX-13': ['explicit page breaks kept', 'landscape section kept'],
  // The editor schema has no anchors: an internal link keeps its text but loses its target.
  'DOCX-28': ['bookmark (link target) kept'],
  // Comments are not imported; the import warns about them.
  'DOCX-35': ['comment body kept (ZQ35B)'],
  // Page headers and footers are not imported; the import warns about them.
  'DOCX-40': ['ZQ40A present (missing)', 'ZQ40B present (missing)'],
  // Text direction is not imported.
  'DOCX-48': ['right-to-left direction kept']
}

/**
 * The host stores imported images as blobs referenced by `file-id`; emulate that, so the export
 * receives image bytes the way it does in the application.
 */
function hostImages (markup: MarkupNode): { markup: MarkupNode, images: Map<string, Uint8Array> } {
  const images = new Map<string, Uint8Array>()
  const host = (node: MarkupNode): MarkupNode => {
    const m = node.type === 'image' ? /^data:[^;]+;base64,(.*)$/.exec(String(node.attrs?.src ?? '')) : null
    const attrs: Record<string, AttrValue> | undefined =
      m !== null ? { ...node.attrs, 'file-id': `corpus-image-${images.size + 1}` } : node.attrs
    if (m !== null) {
      images.set(String(attrs?.['file-id']), new Uint8Array(Buffer.from(m[1], 'base64')))
    }
    return {
      ...node,
      ...(attrs !== undefined ? { attrs } : {}),
      ...(node.content !== undefined ? { content: node.content.map(host) } : {})
    }
  }
  return { markup: host(markup), images }
}

describe('DOCX import corpus', () => {
  let imported: DocxToMarkupResult
  let results: Map<string, CheckResult[]>
  let regressions: Array<{ id: string } & CheckResult>

  beforeAll(async () => {
    const docx = await buildCorpusDocx()
    imported = await docxToMarkup(docx)
    const context = analyse(imported.markup)
    results = new Map(corpusTests.map((test) => [test.id, evaluate(test, context(test))]))

    // Second pass: what the DOCX export loses on top of the import.
    const hosted = hostImages(imported.markup)
    const again = await docxToMarkup(await markupToDocx(hosted.markup, { images: hosted.images }))
    const contextAgain = analyse(again.markup)
    regressions = corpusTests.flatMap((test) => {
      const first = results.get(test.id) ?? []
      return (
        evaluate(test, contextAgain(test))
          // Both runs evaluate the same checks, in the same order.
          .filter((second, i) => first[i].ok && !second.ok)
          .map((second) => ({ id: test.id, ...second }))
      )
    })

    const reportDir = process.env.CORPUS_REPORT_DIR
    if (reportDir !== undefined && reportDir !== '') {
      const rows: TestSummary[] = corpusTests.map((test) => summarise(test, results.get(test.id) ?? []))
      mkdirSync(reportDir, { recursive: true })
      writeFileSync(join(reportDir, 'docx-import-corpus.docx'), docx)
      writeFileSync(join(reportDir, 'import.html'), imported.html)
      writeFileSync(join(reportDir, 'import-markup.json'), JSON.stringify(imported.markup, null, 2))
      writeFileSync(join(reportDir, 'roundtrip-markup.json'), JSON.stringify(again.markup, null, 2))
      writeFileSync(
        join(reportDir, 'report.md'),
        renderReport({
          tests: corpusTests,
          rows,
          regressions,
          warnings: imported.warnings,
          messages: imported.messages
        })
      )
    }
  }, 60_000)

  it.each(corpusTests.map((test) => [`${test.id} ${test.title}`, test.id]))('%s', (_name, id) => {
    const failed = (results.get(id) ?? []).filter((result) => !result.ok).map(describeResult)
    expect(failed).toEqual(KNOWN_LOSSES[id] ?? [])
  })

  it('warns about what it left out, and finds no text missing', () => {
    expect(imported.warnings).toEqual([
      { code: 'hidden-text', count: 1 },
      { code: 'formula', count: 1 },
      { code: 'header-footer', count: 2 },
      { code: 'comments', count: 1 }
    ])
  })

  it('loses nothing more through a DOCX export and a second import', () => {
    expect(regressions.map((reg) => `${reg.id}: ${describeResult(reg)}`)).toEqual([])
  })
})
