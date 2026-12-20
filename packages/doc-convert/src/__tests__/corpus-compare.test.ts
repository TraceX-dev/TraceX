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

// Manual tool, skipped unless asked for: runs the corpus through other DOCX converters and
// grades them with the same checks as the product's import. It needs pandoc and LibreOffice:
//   CORPUS_COMPARE_DIR=/tmp/compare PANDOC=pandoc SOFFICE=soffice npx jest src/__tests__/corpus-compare.test.ts
//
// Every converter's HTML goes through the product's HTML -> markup step (after a small
// adapter, see `adapt`), so the grades say what would reach a TraceX document if that
// converter replaced mammoth. A converter that is not available is reported as not run.

import { htmlToMarkup } from '@hcengineering/text-html'
import { type MarkupNode } from '@hcengineering/text-core'
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import mammoth from 'mammoth'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { conformToSchema, docxToMarkup } from '..'
import { applyDocxCellFills, extractDocxCellFills } from '../word-utils'
import { buildCorpusDocx, corpusTests } from './corpus/corpus'
import { analyse, describeResult, evaluate, summarise, type TestSummary } from './corpus/evaluate'

interface Converted {
  html?: string
  markup?: MarkupNode
  version?: string
}

type Converter = (docx: Buffer, file: string) => Promise<Converted>

const outDir = process.env.CORPUS_COMPARE_DIR ?? ''
const describeIfAsked = outDir !== '' ? describe : describe.skip

// htmlToMarkup keeps the source of any tag it does not know as literal text. mammoth only emits
// tags it knows; other converters need this adapter: drop column definitions and style sheets,
// unwrap every other unknown tag and keep its content.
const KNOWN_TAGS = new Set(
  'b em i s strong u sup sub h1 h2 h3 h4 h5 h6 blockquote pre hr br ol ul li img table tr th td p span code a thead tbody'.split(
    ' '
  )
)

function adapt (html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<colgroup[\s\S]*?<\/colgroup>|<col\b[^>]*>/gi, '')
    .replace(/<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g, (tag, name: string) =>
      KNOWN_TAGS.has(name.toLowerCase()) ? tag : ''
    )
}

function fromHtml (html: string): MarkupNode {
  return conformToSchema(htmlToMarkup(html))
}

const converters: Record<string, Converter> = {
  'TraceX now (mammoth + preprocessing)': async (docx) => ({ markup: (await docxToMarkup(docx)).markup }),
  'mammoth alone': async (docx) => {
    const html = (await mammoth.convertToHtml({ buffer: docx })).value.replace(
      /<input\b[^>]*type="checkbox"[^>]*>/gi,
      (tag) => (/\bchecked\b/.test(tag) ? '☒' : '☐')
    )
    return { html, markup: applyDocxCellFills(fromHtml(html), await extractDocxCellFills(docx)) }
  },
  pandoc: async (_docx, file) => {
    const bin = process.env.PANDOC ?? 'pandoc'
    const version = execFileSync(bin, ['--version']).toString().split('\n')[0]
    const html = execFileSync(bin, ['-f', 'docx', '-t', 'html', '--wrap=none', file], { maxBuffer: 1 << 28 }).toString()
    return { html, version }
  },
  'LibreOffice (HTML export)': async (_docx, file) => {
    const bin = process.env.SOFFICE ?? 'soffice'
    const dir = mkdtempSync(join(tmpdir(), 'corpus-lo-'))
    try {
      execFileSync(bin, ['--headless', '--convert-to', 'html', '--outdir', dir, file], {
        stdio: 'ignore',
        timeout: 150_000
      })
      const html = readFileSync(join(dir, basename(file).replace(/\.docx$/, '.html')), 'utf8')
      const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html
      // LibreOffice hard-wraps its HTML source; collapse that the way any HTML consumer does.
      return { html: body.replace(/\s*\n\s*/g, ' ') }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

describeIfAsked('DOCX converters compared on the corpus', () => {
  it('writes compare.md', async () => {
    mkdirSync(outDir, { recursive: true })
    const docx = await buildCorpusDocx()
    const file = join(outDir, 'corpus.docx')
    writeFileSync(file, docx)

    const columns: Array<{ name: string, version?: string, rows?: TestSummary[], error?: string }> = []
    for (const [name, convert] of Object.entries(converters)) {
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
      try {
        const result = await convert(docx, file)
        const markup = result.markup ?? fromHtml(adapt(result.html ?? ''))
        if (result.html !== undefined) writeFileSync(join(outDir, `${slug}.html`), result.html)
        writeFileSync(join(outDir, `${slug}.markup.json`), JSON.stringify(markup, null, 2))
        const context = analyse(markup)
        columns.push({
          name,
          version: result.version,
          rows: corpusTests.map((test) => summarise(test, evaluate(test, context(test))))
        })
      } catch (err: unknown) {
        columns.push({ name, error: (err instanceof Error ? err.message : String(err)).split('\n')[0] })
      }
    }

    const ran = columns.filter((c): c is typeof c & { rows: TestSummary[] } => c.rows !== undefined)
    const count = (rows: TestSummary[], fn: (row: TestSummary) => boolean): number => rows.filter(fn).length
    const letter: Record<string, string> = { Critical: 'C', Major: 'M', Minor: 'm', '—': '·' }
    const lines = ['# DOCX converters compared on the corpus', '']
    lines.push(
      `Each converter's HTML goes through the product's HTML -> markup step, then the same ${corpusTests.length} tests.`,
      ''
    )
    lines.push('| Converter | Content intact | Critical | Major | Minor | Clean |', '|---|---|---|---|---|---|')
    for (const c of ran) {
      lines.push(
        `| ${c.name} | ${count(c.rows, (x) => x.content === 'OK')} | ${count(c.rows, (x) => x.severity === 'Critical')} | ` +
          `${count(c.rows, (x) => x.severity === 'Major')} | ${count(c.rows, (x) => x.severity === 'Minor')} | ${count(c.rows, (x) => x.severity === '—')} |`
      )
    }
    for (const c of columns.filter((x) => x.error !== undefined)) {
      lines.push('', `${c.name}: not run (${c.error ?? ''})`)
    }
    lines.push('', '## Per test', '', 'C = critical, M = major, m = minor, · = clean.', '')
    lines.push(
      `| Test | Construct | ${ran.map((c) => c.name).join(' | ')} |`,
      `|---|---|${ran.map(() => '---').join('|')}|`
    )
    corpusTests.forEach((test, i) => {
      lines.push(`| ${test.id} | ${test.title} | ${ran.map((c) => letter[c.rows[i].severity]).join(' | ')} |`)
    })
    lines.push('', '## Critical failures', '')
    for (const c of ran) {
      lines.push(`### ${c.name}`, '')
      const critical = c.rows.filter((row) => row.severity === 'Critical')
      if (critical.length === 0) lines.push('None.')
      for (const row of critical) {
        const failed = row.failed.filter((f) => f.severity === 'Critical').map(describeResult)
        lines.push(`- ${row.id} ${row.title}: ${failed.join('; ')}`)
      }
      lines.push('')
    }
    const versions = ran.filter((c) => c.version !== undefined).map((c) => `${c.name}: ${c.version ?? ''}`)
    if (versions.length > 0) lines.push(`Versions: ${versions.join('; ')}`, '')
    writeFileSync(join(outDir, 'compare.md'), lines.join('\n'))
    writeFileSync(join(outDir, 'compare.json'), JSON.stringify(columns, null, 2))
    expect(ran.length).toBeGreaterThan(0)
  }, 600_000)
})
