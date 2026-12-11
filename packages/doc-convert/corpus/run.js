//
// Builds the DOCX corpus, imports it with docxToMarkup and reports what was lost.
//
//   node corpus/run.js            (from packages/doc-convert, after `rushx build`)
//
// Output (corpus/out):
//   docx-import-corpus.docx   the corpus itself - can also be imported by hand in the app
//   import.html               intermediate HTML produced by mammoth
//   import-markup.json        resulting markup
//   report.md / report.json   per-test results
//
// A second pass exports the imported markup back to DOCX (markupToDocx) and re-imports it,
// to show what the DOCX export loses on top of the import.
//
'use strict'
const fs = require('fs')
const path = require('path')
const { tests, buildDocx } = require('./corpus')
const { docxToMarkup, markupToDocx } = require('../lib')

const OUT = path.join(__dirname, 'out')
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'tableRow', 'codeBlock', 'blockquote', 'todoItem', 'taskItem'])
const SEVERITY = { keep: 'Critical', drop: 'Critical', order: 'Critical', content: 'Critical', structure: 'Major', form: 'Minor' }

function plainText (node) {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  const inner = (node.content ?? []).map(plainText).join('')
  if (node.type === 'tableCell' || node.type === 'tableHeader') return inner.replace(/\n$/, '') + '\t'
  return BLOCKS.has(node.type) ? inner + '\n' : inner
}

function walk (node, anc, fn) {
  fn(node, anc)
  for (const child of node.content ?? []) walk(child, [...anc, node], fn)
}

function analyse (markup) {
  const text = plainText(markup)
  const fullJson = JSON.stringify(markup)
  const sections = new Map()
  let current
  for (const node of markup.content ?? []) {
    const m = /^(DOCX-\d\d) /.exec(plainText(node).trim())
    if (m !== null && node.type === 'heading') {
      current = []
      sections.set(m[1], current)
    } else if (current !== undefined) {
      current.push(node)
    }
  }
  const find = (token) => {
    let found
    walk(markup, [], (node, anc) => {
      if (found === undefined && node.type === 'text' && (node.text ?? '').includes(token)) found = { node, anc }
    })
    return found
  }
  return (test) => {
    const nodes = sections.get(test.id) ?? []
    const root = { type: 'doc', content: nodes }
    return {
      text,
      fullJson,
      sectionFound: sections.has(test.id),
      sec: plainText(root),
      secJson: JSON.stringify(nodes),
      has: (s) => text.includes(s),
      secNodes: (type) => {
        const out = []
        walk(root, [], (node) => { if (node.type === type) out.push(node) })
        return out
      },
      mark: (token, type) => (find(token)?.node.marks ?? []).find((m) => m.type === type),
      anc: (token) => find(token)?.anc ?? [],
      ancCount: (token, type) => (find(token)?.anc ?? []).filter((n) => n.type === type).length
    }
  }
}

function count (haystack, needle) {
  let n = 0
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++
  return n
}

function evaluate (test, c) {
  const results = []
  const add = (kind, label, ok, detail) => results.push({ kind, severity: SEVERITY[kind], label, ok, detail })
  const positions = []
  for (const { token, ci } of test.keep) {
    const hay = ci === true ? c.text.toUpperCase() : c.text
    const needle = ci === true ? token.toUpperCase() : token
    const n = count(hay, needle)
    add('keep', `${token} present`, n === 1, n === 0 ? 'missing' : n > 1 ? `duplicated x${n}` : undefined)
    if (n === 1) positions.push(hay.indexOf(needle))
  }
  for (const { token, why } of test.drop) {
    add('drop', `"${token}" absent`, !c.text.includes(token), why)
  }
  if (test.order !== false && positions.length > 1) {
    add('order', 'sentinels in source order', positions.every((pos, i) => i === 0 || pos > positions[i - 1]), 'order changed')
  }
  for (const check of test.checks) {
    let ok = false
    try {
      ok = check.fn(c) === true
    } catch (err) {
      ok = false
    }
    add(check.kind, check.label, ok)
  }
  return results
}

function grade (results, kinds) {
  const subset = results.filter((r) => kinds.includes(r.kind))
  if (subset.length === 0) return '—'
  const failed = subset.filter((r) => !r.ok).length
  return failed === 0 ? 'OK' : failed === subset.length ? 'LOST' : 'DEGRADED'
}

function summarise (test, results) {
  const failed = results.filter((r) => !r.ok)
  const content = []
  if (failed.some((r) => r.kind === 'keep' && r.detail === 'missing')) content.push('LOSS')
  if (failed.some((r) => r.kind === 'keep' && r.detail !== 'missing')) content.push('DUPLICATED')
  if (failed.some((r) => r.kind === 'drop')) content.push('REVEALED')
  if (failed.some((r) => r.kind === 'content' || r.kind === 'order')) content.push('ALTERED')
  const severity = ['Critical', 'Major', 'Minor'].find((s) => failed.some((r) => r.severity === s)) ?? '—'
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

function tally (rows, key) {
  const counts = {}
  for (const row of rows) counts[row[key]] = (counts[row[key]] ?? 0) + 1
  return Object.entries(counts).sort().map(([k, v]) => `| ${k} | ${v} |`).join('\n')
}

async function main () {
  fs.mkdirSync(OUT, { recursive: true })
  const docx = await buildDocx()
  fs.writeFileSync(path.join(OUT, 'docx-import-corpus.docx'), docx)

  const imported = await docxToMarkup(docx)
  fs.writeFileSync(path.join(OUT, 'import.html'), imported.html)
  fs.writeFileSync(path.join(OUT, 'import-markup.json'), JSON.stringify(imported.markup, null, 2))

  const ctx1 = analyse(imported.markup)
  const stage1 = tests.map((test) => evaluate(test, ctx1(test)))
  const rows = tests.map((test, i) => summarise(test, stage1[i]))
  const unsegmented = tests.filter((test) => !ctx1(test).sectionFound).map((test) => test.id)

  // Second pass: imported markup -> DOCX export -> import again.
  const regressions = []
  let roundTripError
  try {
    // The host stores imported images as blobs referenced by `file-id`; emulate that so the
    // export receives image bytes the way it does in the application.
    const images = new Map()
    const hosted = JSON.parse(JSON.stringify(imported.markup))
    walk(hosted, [], (node) => {
      const src = node.type === 'image' ? String(node.attrs?.src ?? '') : ''
      const m = /^data:[^;]+;base64,(.*)$/.exec(src)
      if (m !== null) {
        const id = `corpus-image-${images.size + 1}`
        images.set(id, new Uint8Array(Buffer.from(m[1], 'base64')))
        node.attrs = { ...node.attrs, 'file-id': id }
      }
    })
    const again = await docxToMarkup(await markupToDocx(hosted, { images }))
    fs.writeFileSync(path.join(OUT, 'roundtrip-markup.json'), JSON.stringify(again.markup, null, 2))
    const ctx2 = analyse(again.markup)
    tests.forEach((test, i) => {
      const second = evaluate(test, ctx2(test))
      stage1[i].forEach((first, k) => {
        if (first.ok && !second[k].ok) regressions.push({ id: test.id, ...second[k] })
      })
    })
  } catch (err) {
    roundTripError = String(err?.stack ?? err)
  }

  const lines = []
  lines.push('# DOCX import corpus - results', '')
  lines.push(`Corpus: \`out/docx-import-corpus.docx\` (${tests.length} tests, ${tests.reduce((n, test) => n + test.keep.length, 0)} sentinels that must survive, ${tests.reduce((n, test) => n + test.drop.length, 0)} strings that must not appear).`)
  lines.push('Pipeline under test: `docxToMarkup` (mammoth -> HTML -> markup). The PDF print stage is not covered.', '')
  lines.push('Severity: **Critical** = text or a value lost / altered / revealed; **Major** = numbering, links, notes, pagination, structure; **Minor** = formatting only.', '')
  lines.push('## Summary', '')
  lines.push('| Content | Tests |', '|---|---|', tally(rows, 'content'), '')
  lines.push('| Structure | Tests |', '|---|---|', tally(rows, 'structure'), '')
  lines.push('| Formatting | Tests |', '|---|---|', tally(rows, 'form'), '')
  lines.push('| Severity | Tests |', '|---|---|', tally(rows, 'severity'), '')
  if (unsegmented.length > 0) lines.push(`Section heading not found for: ${unsegmented.join(', ')} (section-scoped checks fail for these).`, '')
  lines.push('## Per test', '')
  lines.push('| Test | Construct | Content | Structure | Formatting | Severity | Failed checks |', '|---|---|---|---|---|---|---|')
  for (const row of rows) {
    const failed = row.failed.map((f) => `${f.label}${f.detail !== undefined ? ` (${f.detail})` : ''}`).join('; ')
    lines.push(`| ${row.id} | ${row.title} | ${row.content} | ${row.structure} | ${row.form} | ${row.severity} | ${failed} |`)
  }
  lines.push('', '## DOCX export round trip', '')
  lines.push('Checks that pass after the import but fail after `markupToDocx` + a second import. A failure here is lost either by the export or because the export writes it in a form the import does not read.', '')
  if (roundTripError !== undefined) {
    lines.push('Round trip failed:', '', '```', roundTripError, '```')
  } else if (regressions.length === 0) {
    lines.push('No additional losses.')
  } else {
    lines.push('| Test | Severity | Check |', '|---|---|---|')
    for (const reg of regressions) lines.push(`| ${reg.id} | ${reg.severity} | ${reg.label}${reg.detail !== undefined ? ` (${reg.detail})` : ''} |`)
  }
  lines.push('', '## mammoth messages', '')
  const messages = [...new Set(imported.messages)]
  lines.push(messages.length === 0 ? 'None.' : messages.map((m) => `- ${m}`).join('\n'), '')

  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'))
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ rows, regressions, messages: imported.messages }, null, 2))
  console.log(lines.join('\n'))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
