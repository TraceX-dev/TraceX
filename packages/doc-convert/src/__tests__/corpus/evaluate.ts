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

// Test code, not product code: grades imported markup against the corpus of `corpus.ts`.

import { type MarkupMark, type MarkupNode, MarkupNodeType } from '@hcengineering/text-core'
import { type CheckKind, type CorpusContext, type CorpusTest } from './corpus'

export type Severity = 'Critical' | 'Major' | 'Minor'
export type ResultKind = 'keep' | 'drop' | 'order' | CheckKind

export interface CheckResult {
  kind: ResultKind
  severity: Severity
  label: string
  ok: boolean
  detail?: string
}

export interface TestSummary {
  id: string
  title: string
  /** OK, or what happened to the text: LOSS, DUPLICATED, REVEALED, ALTERED. */
  content: string
  structure: string
  form: string
  severity: Severity | '—'
  failed: CheckResult[]
}

const SEVERITY: Record<ResultKind, Severity> = {
  keep: 'Critical',
  drop: 'Critical',
  order: 'Critical',
  content: 'Critical',
  structure: 'Major',
  form: 'Minor'
}

const BLOCKS = new Set<string>([
  MarkupNodeType.paragraph,
  MarkupNodeType.heading,
  MarkupNodeType.list_item,
  MarkupNodeType.table_row,
  MarkupNodeType.code_block,
  MarkupNodeType.blockquote,
  MarkupNodeType.todoItem,
  MarkupNodeType.taskItem
])
const SECTION_RE = /^(DOCX-\d\d) /

/** Text of a node: blocks end with a line break, table cells with a tab. */
export function plainText (node: MarkupNode): string {
  if (node.type === MarkupNodeType.text) {
    return node.text ?? ''
  }
  if (node.type === MarkupNodeType.hard_break) {
    return '\n'
  }
  const inner = (node.content ?? []).map(plainText).join('')
  if (node.type === MarkupNodeType.table_cell || node.type === MarkupNodeType.table_header) {
    return inner.replace(/\n$/, '') + '\t'
  }
  return BLOCKS.has(node.type) ? inner + '\n' : inner
}

interface Found {
  node: MarkupNode
  anc: MarkupNode[]
}

/** First text node holding the token, in document order, with its ancestors. */
function findText (node: MarkupNode, token: string, anc: MarkupNode[] = []): Found | undefined {
  if (node.type === MarkupNodeType.text) {
    return (node.text ?? '').includes(token) ? { node, anc } : undefined
  }
  for (const child of node.content ?? []) {
    const found = findText(child, token, [...anc, node])
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

function collect (node: MarkupNode, type: string, out: MarkupNode[] = []): MarkupNode[] {
  if (node.type === type) {
    out.push(node)
  }
  for (const child of node.content ?? []) {
    collect(child, type, out)
  }
  return out
}

/**
 * Index an imported document by test: the section of a test is the run of top-level blocks
 * after its "DOCX-nn" heading.
 */
export function analyse (markup: MarkupNode): (test: CorpusTest) => CorpusContext {
  const text = plainText(markup)
  const fullJson = JSON.stringify(markup)
  const sections = new Map<string, MarkupNode[]>()
  let current: MarkupNode[] | undefined
  for (const node of markup.content ?? []) {
    const m = node.type === MarkupNodeType.heading ? SECTION_RE.exec(plainText(node).trim()) : null
    if (m !== null) {
      current = []
      sections.set(m[1], current)
    } else {
      current?.push(node)
    }
  }
  return (test) => {
    const nodes = sections.get(test.id) ?? []
    const root: MarkupNode = { type: MarkupNodeType.doc, content: nodes }
    return {
      text,
      fullJson,
      sectionFound: sections.has(test.id),
      sec: plainText(root),
      secJson: JSON.stringify(nodes),
      has: (s) => text.includes(s),
      secNodes: (type) => collect(root, type),
      mark: (token, type): MarkupMark | undefined =>
        (findText(markup, token)?.node.marks ?? []).find((m) => m.type === type),
      anc: (token) => findText(markup, token)?.anc ?? [],
      ancCount: (token, type) => (findText(markup, token)?.anc ?? []).filter((n) => n.type === type).length
    }
  }
}

function count (haystack: string, needle: string): number {
  let n = 0
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) {
    n++
  }
  return n
}

/** Run every check of a test. */
export function evaluate (test: CorpusTest, c: CorpusContext): CheckResult[] {
  const results: CheckResult[] = []
  const add = (kind: ResultKind, label: string, ok: boolean, detail?: string): void => {
    results.push({ kind, severity: SEVERITY[kind], label, ok, ...(detail !== undefined ? { detail } : {}) })
  }
  const positions: number[] = []
  for (const { token, ci } of test.keep) {
    const hay = ci === true ? c.text.toUpperCase() : c.text
    const needle = ci === true ? token.toUpperCase() : token
    const n = count(hay, needle)
    add('keep', `${token} present`, n === 1, n === 0 ? 'missing' : n > 1 ? `duplicated x${n}` : undefined)
    if (n === 1) {
      positions.push(hay.indexOf(needle))
    }
  }
  for (const { token, why } of test.drop) {
    add('drop', `"${token}" absent`, !c.text.includes(token), why)
  }
  if (test.order && positions.length > 1) {
    const inOrder = positions.every((pos, i) => i === 0 || pos > positions[i - 1])
    add('order', 'sentinels in source order', inOrder, inOrder ? undefined : 'order changed')
  }
  for (const check of test.checks) {
    let ok = false
    try {
      ok = check.fn(c)
    } catch {
      ok = false
    }
    add(check.kind, check.label, ok)
  }
  return results
}

/** A failed check as one line, e.g. `ZQ40A present (missing)`. */
export function describeResult (result: CheckResult): string {
  return result.detail !== undefined ? `${result.label} (${result.detail})` : result.label
}

function grade (results: CheckResult[], kinds: ResultKind[]): string {
  const subset = results.filter((result) => kinds.includes(result.kind))
  if (subset.length === 0) {
    return '—'
  }
  const failed = subset.filter((result) => !result.ok).length
  return failed === 0 ? 'OK' : failed === subset.length ? 'LOST' : 'DEGRADED'
}

export function summarise (test: CorpusTest, results: CheckResult[]): TestSummary {
  const failed = results.filter((result) => !result.ok)
  const content: string[] = []
  if (failed.some((result) => result.kind === 'keep' && result.detail === 'missing')) content.push('LOSS')
  if (failed.some((result) => result.kind === 'keep' && result.detail !== 'missing')) content.push('DUPLICATED')
  if (failed.some((result) => result.kind === 'drop')) content.push('REVEALED')
  if (failed.some((result) => result.kind === 'content' || result.kind === 'order')) content.push('ALTERED')
  const severity =
    (['Critical', 'Major', 'Minor'] as const).find((s) => failed.some((result) => result.severity === s)) ?? '—'
  return {
    id: test.id,
    title: test.title,
    content: content.length > 0 ? content.join(' + ') : 'OK',
    structure: grade(results, ['structure']),
    form: grade(results, ['form']),
    severity,
    failed
  }
}

function tally (rows: TestSummary[], key: 'content' | 'structure' | 'form' | 'severity'): string {
  const counts = new Map<string, number>()
  for (const row of rows) {
    counts.set(row[key], (counts.get(row[key]) ?? 0) + 1)
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `| ${k} | ${v} |`)
    .join('\n')
}

export interface ReportInput {
  tests: CorpusTest[]
  rows: TestSummary[]
  /** Checks that pass after the import and fail after an export and a second import. */
  regressions: Array<{ id: string } & CheckResult>
  warnings: Array<{ code: string, count: number, details?: string[] }>
  messages: string[]
}

/** The results as a Markdown report. */
export function renderReport ({ tests, rows, regressions, warnings, messages }: ReportInput): string {
  const sentinels = tests.reduce((n, test) => n + test.keep.length, 0)
  const forbidden = tests.reduce((n, test) => n + test.drop.length, 0)
  const lines: string[] = ['# DOCX import corpus - results', '']
  lines.push(
    `${tests.length} tests, ${sentinels} sentinels that must survive, ${forbidden} strings that must not appear.`,
    'Pipeline under test: `docxToMarkup`. The PDF print stage is not covered.',
    '',
    'Severity: **Critical** = text or a value lost / altered / revealed; **Major** = numbering, links, notes, pagination, structure; **Minor** = formatting only.',
    ''
  )
  lines.push('## Summary', '')
  lines.push('| Content | Tests |', '|---|---|', tally(rows, 'content'), '')
  lines.push('| Structure | Tests |', '|---|---|', tally(rows, 'structure'), '')
  lines.push('| Formatting | Tests |', '|---|---|', tally(rows, 'form'), '')
  lines.push('| Severity | Tests |', '|---|---|', tally(rows, 'severity'), '')
  lines.push('## Per test', '')
  lines.push(
    '| Test | Construct | Content | Structure | Formatting | Severity | Failed checks |',
    '|---|---|---|---|---|---|---|'
  )
  for (const row of rows) {
    lines.push(
      `| ${row.id} | ${row.title} | ${row.content} | ${row.structure} | ${row.form} | ${row.severity} | ${row.failed.map(describeResult).join('; ')} |`
    )
  }
  lines.push('', '## DOCX export round trip', '')
  lines.push('Checks that pass after the import but fail after `markupToDocx` and a second import.', '')
  if (regressions.length === 0) {
    lines.push('No additional losses.')
  } else {
    lines.push('| Test | Severity | Check |', '|---|---|---|')
    for (const reg of regressions) {
      lines.push(`| ${reg.id} | ${reg.severity} | ${describeResult(reg)} |`)
    }
  }
  lines.push('', '## Import warnings shown to the user', '')
  lines.push(
    warnings.length === 0
      ? 'None.'
      : warnings
          .map((w) => `- ${w.code}: ${w.count}${w.details !== undefined ? ` (${w.details.join(', ')})` : ''}`)
          .join('\n')
  )
  lines.push('', '## Converter messages', '')
  const unique = [...new Set(messages)]
  lines.push(unique.length === 0 ? 'None.' : unique.map((m) => `- ${m}`).join('\n'), '')
  return lines.join('\n')
}
