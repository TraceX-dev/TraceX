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

import core, { parseIdentifier, type CustomSequence, type TxOperations } from '@hcengineering/core'
import documents, {
  DOCUMENT_SEQUENCE_NAMESPACE,
  DOCUMENT_SEQUENCE_KEY,
  TEMPLATE_SEQUENCE_SCOPE,
  TEMPLATE_PREFIX,
  DocumentState,
  type Document,
  type DocumentTemplate
} from '@hcengineering/controlled-documents'

export interface DocumentCleanupSelection {
  codes: string[]
  ids: string[]
}

export interface DocumentCleanupSnapshot {
  documents: Document[]
  templates: DocumentTemplate[]
  counters: CustomSequence[]
}

export interface NumberRange {
  from: number
  to: number
}

export interface CleanupNumbering {
  kind: 'document-sequence' | 'code-prefix'
  namespace: string
  scope: string
  sequence: string
  counterIds: string[]
  storedCounter: number
  templateHint: number
  selectedNumbers: number[]
  stillUsedNumbers: number[]
  freedNumbers: number[]
  newlyCreatedGaps: number[]
  removedTailNumbers: number[]
  gapsBefore: NumberRange[]
  gapsAfter: NumberRange[]
  remainingMaximum: number
  proposedCounter: number
  nextWithoutReset: number
  nextAfterReset: number
  nextDefaultCodeAfterReset?: string
  nextDefaultNumberAfterReset?: number
  defaultCodeConflicts: string[]
}

export interface DocumentCleanupCandidate {
  id: string
  code: string
  title: string
  state: DocumentState
  version: string
  template?: string
  seqNumber: number
}

export interface DocumentCleanupReport {
  dryRun: true
  selection: DocumentCleanupSelection
  candidates: DocumentCleanupCandidate[]
  issues: string[]
  numbering: CleanupNumbering[]
  createsSequenceGaps: boolean
}

/** Parse explicit selectors; an empty selection must never mean the entire workspace. */
export function parseDocumentCleanupSelection (codes?: string, ids?: string): DocumentCleanupSelection {
  const parse = (value: string | undefined): string[] => {
    if (value === undefined) return []
    const items = value.split(',').map((item) => item.trim())
    if (items.some((item) => item === '')) throw new Error('Document selectors must not contain empty entries')
    return [...new Set(items)]
  }
  const selection: DocumentCleanupSelection = { codes: parse(codes), ids: parse(ids) }
  if (selection.codes.length + selection.ids.length === 0) {
    throw new Error('Specify at least one document code or ID')
  }
  return selection
}

function uniqueNumbers (values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b)
}

function validNumber (value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER
}

function maximum (values: number[]): number {
  return values.reduce((result, value) => Math.max(result, value), 0)
}

/** Describe gaps using ranges so sparse or large sequences cannot produce unbounded output. */
function gaps (values: number[]): NumberRange[] {
  const result: NumberRange[] = []
  let next = 1
  for (const value of uniqueNumbers(values)) {
    if (value > next) result.push({ from: next, to: value - 1 })
    next = value + 1
  }
  return result
}

interface NumberingInput {
  kind: CleanupNumbering['kind']
  namespace: string
  scope: string
  sequence: string
  before: number[]
  remaining: number[]
  selected: number[]
  templateHint: number
}

function analyzeNumbering (
  snapshot: DocumentCleanupSnapshot,
  input: NumberingInput,
  issues: string[]
): CleanupNumbering {
  const counters = snapshot.counters.filter(
    (counter) =>
      counter.namespace === input.namespace &&
      (counter.scope ?? '') === input.scope &&
      counter.prefix === input.sequence
  )
  const name = `${input.namespace}/${input.scope}/${input.sequence}`
  if (counters.length > 1) issues.push(`Multiple counters exist for ${name}`)
  for (const counter of counters) {
    if (
      !Number.isSafeInteger(counter.sequence) ||
      counter.sequence < 0 ||
      counter.sequence >= Number.MAX_SAFE_INTEGER
    ) {
      issues.push(`Invalid counter value for ${counter._id}`)
    }
  }
  const storedCounter = maximum(counters.map((counter) => counter.sequence))
  const remainingNumbers = new Set(input.remaining)
  const remainingMaximum = maximum(input.remaining)
  const selectedNumbers = uniqueNumbers(input.selected)
  const freedNumbers = selectedNumbers.filter((number) => !remainingNumbers.has(number))
  const result: CleanupNumbering = {
    kind: input.kind,
    namespace: input.namespace,
    scope: input.scope,
    sequence: input.sequence,
    counterIds: counters.map((counter) => counter._id),
    storedCounter,
    templateHint: input.templateHint,
    selectedNumbers,
    stillUsedNumbers: selectedNumbers.filter((number) => remainingNumbers.has(number)),
    freedNumbers,
    newlyCreatedGaps: freedNumbers.filter((number) => number < remainingMaximum),
    removedTailNumbers: freedNumbers.filter((number) => number > remainingMaximum),
    gapsBefore: gaps(input.before),
    gapsAfter: gaps(input.remaining),
    remainingMaximum,
    proposedCounter: remainingMaximum,
    nextWithoutReset: Math.max(storedCounter, input.templateHint, remainingMaximum) + 1,
    nextAfterReset: remainingMaximum + 1,
    defaultCodeConflicts: []
  }
  return result
}

/** Analyze hypothetical deletion without allocating numbers, updating counters or removing documents. */
export function analyzeDocumentCleanup (
  snapshot: DocumentCleanupSnapshot,
  selection: DocumentCleanupSelection
): DocumentCleanupReport {
  if (selection.codes.length + selection.ids.length === 0) throw new Error('An explicit document selection is required')
  const issues: string[] = []
  const selectedIds = new Set(selection.ids)
  for (const id of selection.ids) {
    if (!snapshot.documents.some((document) => document._id === id)) issues.push(`Document ID not found: ${id}`)
  }
  for (const code of selection.codes) {
    const matches = snapshot.documents.filter((document) => document.code === code)
    if (matches.length === 0) issues.push(`Document code not found: ${code}`)
    if (matches.length > 1 && matches.some((document) => !selectedIds.has(document._id))) {
      issues.push(
        `Ambiguous code ${code}: specify every intended version by ID (${matches.map((document) => document._id).join(', ')})`
      )
      continue
    }
    for (const document of matches) selectedIds.add(document._id)
  }
  const selected = snapshot.documents.filter((document) => selectedIds.has(document._id))
  const remaining = snapshot.documents.filter((document) => !selectedIds.has(document._id))
  for (const document of selected) {
    if (document.state !== DocumentState.Deleted && document.state !== DocumentState.Archived) {
      issues.push(`Document ${document._id} (${document.code}) is ${document.state}, not deleted or archived`)
    }
    if (remaining.some((entry) => entry.template === document._id)) {
      issues.push(`Template ${document._id} is still used by retained documents`)
    }
  }

  const numbering: CleanupNumbering[] = []
  const scopes = new Set(selected.map((document) => document.template ?? TEMPLATE_SEQUENCE_SCOPE))
  for (const scope of scopes) {
    const sameScope = (document: Document): boolean => (document.template ?? TEMPLATE_SEQUENCE_SCOPE) === scope
    const before = snapshot.documents.filter(sameScope)
    for (const document of before) {
      if (!validNumber(document.seqNumber)) issues.push(`Invalid seqNumber for document ${document._id}`)
    }
    const template = snapshot.templates.find((entry) => entry._id === scope)
    if (scope !== TEMPLATE_SEQUENCE_SCOPE && template === undefined) issues.push(`Template not found: ${scope}`)
    const templateHint = template?.sequence ?? 0
    if (!Number.isSafeInteger(templateHint) || templateHint < 0 || templateHint >= Number.MAX_SAFE_INTEGER) {
      issues.push(`Invalid template sequence hint for ${scope}`)
    }
    const input: NumberingInput = {
      kind: 'document-sequence',
      namespace: DOCUMENT_SEQUENCE_NAMESPACE,
      scope,
      sequence: DOCUMENT_SEQUENCE_KEY,
      before: before.map((document) => document.seqNumber).filter(validNumber),
      remaining: remaining
        .filter(sameScope)
        .map((document) => document.seqNumber)
        .filter(validNumber),
      selected: selected
        .filter(sameScope)
        .map((document) => document.seqNumber)
        .filter(validNumber),
      templateHint
    }
    const analysis = analyzeNumbering(snapshot, input, issues)
    const prefix = scope === TEMPLATE_SEQUENCE_SCOPE ? TEMPLATE_PREFIX : template?.docPrefix
    if (prefix !== undefined) {
      let next = analysis.nextAfterReset
      const occupied = new Set(remaining.map((document) => document.code))
      while (occupied.has(`${prefix}-${next}`)) {
        analysis.defaultCodeConflicts.push(`${prefix}-${next}`)
        next++
      }
      analysis.nextDefaultCodeAfterReset = `${prefix}-${next}`
      analysis.nextDefaultNumberAfterReset = next
    }
    numbering.push(analysis)
  }

  const parsed = snapshot.documents.map((document) => ({ document, identifier: parseIdentifier(document.code) }))
  const prefixes = new Set(
    parsed
      .filter(({ document }) => selectedIds.has(document._id))
      .flatMap(({ identifier }) => (identifier === null ? [] : [identifier.prefix]))
  )
  for (const prefix of prefixes) {
    const samePrefix = parsed.filter(({ identifier }) => identifier?.prefix === prefix)
    const input: NumberingInput = {
      kind: 'code-prefix',
      namespace: 'documents',
      scope: '',
      sequence: prefix,
      before: samePrefix.map(({ identifier }) => identifier?.sequence ?? 0).filter(validNumber),
      remaining: samePrefix
        .filter(({ document }) => !selectedIds.has(document._id))
        .map(({ identifier }) => identifier?.sequence ?? 0)
        .filter(validNumber),
      selected: samePrefix
        .filter(({ document }) => selectedIds.has(document._id))
        .map(({ identifier }) => identifier?.sequence ?? 0)
        .filter(validNumber),
      templateHint: 0
    }
    numbering.push(analyzeNumbering(snapshot, input, issues))
  }

  const report: DocumentCleanupReport = {
    dryRun: true,
    selection,
    candidates: selected.map((document): DocumentCleanupCandidate => ({
      id: document._id,
      code: document.code,
      title: document.title,
      state: document.state,
      version: `${document.major}.${document.minor}`,
      template: document.template,
      seqNumber: document.seqNumber
    })),
    issues,
    numbering,
    createsSequenceGaps: numbering.some((entry) => entry.newlyCreatedGaps.length > 0)
  }
  return report
}

/** Read all states and versions, including archived/deleted records that still reserve numbers. */
export async function inspectDocumentCleanup (
  client: Pick<TxOperations, 'findAll'>,
  selection: DocumentCleanupSelection
): Promise<DocumentCleanupReport> {
  return analyzeDocumentCleanup(await readDocumentCleanupSnapshot(client), selection)
}

/** Load the same complete numbering inputs for dry-run and pre-apply validation. */
export async function readDocumentCleanupSnapshot (
  client: Pick<TxOperations, 'findAll'>
): Promise<DocumentCleanupSnapshot> {
  const [allDocuments, templates, counters] = await Promise.all([
    client.findAll(documents.class.Document, {}),
    client.findAll(documents.mixin.DocumentTemplate, {}),
    client.findAll(core.class.CustomSequence, { namespace: { $in: [DOCUMENT_SEQUENCE_NAMESPACE, 'documents'] } })
  ])
  const snapshot: DocumentCleanupSnapshot = {
    documents: allDocuments.sort((a, b) => a._id.localeCompare(b._id)),
    templates: templates.sort((a, b) => a._id.localeCompare(b._id)),
    counters: counters.sort((a, b) => a._id.localeCompare(b._id))
  }
  return snapshot
}
