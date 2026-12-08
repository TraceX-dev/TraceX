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

import { toFindResult, type Ref, type TxOperations } from '@hcengineering/core'
import documents, { DocumentState, type Document, type DocumentTemplate } from '@hcengineering/controlled-documents'
import { analyzeDocumentCleanup, inspectDocumentCleanup, parseDocumentCleanupSelection } from './document-cleanup'
import {
  counterFixture,
  documentFixture,
  snapshotFixture,
  templateFixture,
  TEMPLATE
} from './document-cleanup.test-utils'

describe('Document cleanup numbering analysis', () => {
  it('distinguishes removing the tail from creating internal gaps and accounts for both stored hints', () => {
    const snapshot = snapshotFixture(
      [1, 2, 3, 4].map((number) => documentFixture(number)),
      10
    )
    snapshot.counters[0].sequence = 12
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-3,SOP-4'))
    expect(report.issues).toEqual([])
    expect(report.createsSequenceGaps).toBe(false)
    expect(report.numbering[0]).toMatchObject({
      freedNumbers: [3, 4],
      removedTailNumbers: [3, 4],
      newlyCreatedGaps: [],
      remainingMaximum: 2,
      proposedCounter: 2,
      nextWithoutReset: 13,
      nextAfterReset: 3,
      nextDefaultCodeAfterReset: 'SOP-3'
    })
  })

  it('reports an internal gap that resetting the counter cannot fill automatically', () => {
    const snapshot = snapshotFixture(
      [1, 2, 3].map((number) => documentFixture(number)),
      3
    )
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-2'))
    expect(report.createsSequenceGaps).toBe(true)
    expect(report.numbering[0]).toMatchObject({
      newlyCreatedGaps: [2],
      removedTailNumbers: [],
      gapsBefore: [],
      gapsAfter: [{ from: 2, to: 2 }],
      nextAfterReset: 4
    })
  })

  it('counts retained archived/deleted versions as occupied numbers', () => {
    const snapshot = snapshotFixture(
      [documentFixture(1, { state: DocumentState.Archived }), documentFixture(2), documentFixture(3)],
      3
    )
    expect(
      analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-2')).numbering[0].newlyCreatedGaps
    ).toEqual([2])
  })

  it('does not free a number if another version remains', () => {
    const first = documentFixture(2)
    const second = documentFixture(2, { _id: 'version-two' as Ref<Document>, minor: 1 })
    const snapshot = snapshotFixture([first, second], 2)
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection(undefined, first._id))
    expect(report.numbering[0]).toMatchObject({ stillUsedNumbers: [2], freedNumbers: [] })
  })

  it('requires explicit IDs for duplicate codes or multiple versions', () => {
    const first = documentFixture(2)
    const second = documentFixture(2, { _id: 'version-two' as Ref<Document> })
    const snapshot = snapshotFixture([first, second], 2)
    const ambiguous = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-2'))
    expect(ambiguous.issues.join()).toContain('Ambiguous code')
    expect(ambiguous.candidates).toHaveLength(0)
    const explicit = analyzeDocumentCleanup(
      snapshot,
      parseDocumentCleanupSelection(undefined, `${first._id},${second._id}`)
    )
    expect(explicit.candidates).toHaveLength(2)
    expect(explicit.numbering[0].freedNumbers).toEqual([2])
  })

  it('reports code conflicts across templates sharing a prefix', () => {
    const other = 'template-two' as Ref<DocumentTemplate>
    const selected = documentFixture(2)
    const snapshot = snapshotFixture(
      [documentFixture(1), selected, documentFixture(2, { _id: 'other-doc' as Ref<Document>, template: other })],
      2
    )
    snapshot.templates.push(templateFixture(2, other))
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection(undefined, selected._id))
    expect(report.numbering[0]).toMatchObject({
      nextAfterReset: 2,
      nextDefaultNumberAfterReset: 3,
      nextDefaultCodeAfterReset: 'SOP-3',
      defaultCodeConflicts: ['SOP-2']
    })
    expect(report.numbering[1].stillUsedNumbers).toEqual([2])
  })

  it('analyzes per-template numbers independently of custom code suffixes', () => {
    const snapshot = snapshotFixture([documentFixture(1), documentFixture(2, { code: 'CUSTOM-7' })], 2)
    snapshot.counters.push(counterFixture(70, 'documents', '', 'CUSTOM'))
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('CUSTOM-7'))
    expect(report.numbering[0].freedNumbers).toEqual([2])
    expect(report.numbering[1]).toMatchObject({
      kind: 'code-prefix',
      sequence: 'CUSTOM',
      freedNumbers: [7],
      storedCounter: 70,
      proposedCounter: 0
    })
  })

  it('uses compact ranges for sparse large sequences', () => {
    const snapshot = snapshotFixture([documentFixture(1), documentFixture(1_000_000_000)], 1_000_000_000)
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-1000000000'))
    expect(report.numbering[0].gapsBefore).toEqual([{ from: 2, to: 999_999_999 }])
    expect(report.numbering[0].gapsAfter).toEqual([])
  })

  it('blocks active selections, missing selectors and duplicate counters', () => {
    const snapshot = snapshotFixture([documentFixture(2, { state: DocumentState.Effective })], 2)
    snapshot.counters.push(counterFixture(3))
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-2,NOT-FOUND', 'missing-id'))
    expect(report.issues.join()).toContain('not deleted or archived')
    expect(report.issues.join()).toContain('Document code not found')
    expect(report.issues.join()).toContain('Document ID not found')
    expect(report.issues.join()).toContain('Multiple counters')
  })

  it('does not permit deleting a template still used by a retained document', () => {
    const template = templateFixture(2)
    const snapshot = snapshotFixture([template, documentFixture(1)], 2)
    expect(
      analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection(undefined, template._id)).issues.join()
    ).toContain('still used by retained documents')
  })

  it.each(['', ' ', ',', 'SOP-1,'])('rejects empty selector components: %j', (value) => {
    expect(() => parseDocumentCleanupSelection(value)).toThrow()
  })

  it('requires an explicit selection', () => {
    expect(() => parseDocumentCleanupSelection()).toThrow('at least one')
  })

  it('uses only read calls and includes all document statuses', async () => {
    const snapshot = snapshotFixture([documentFixture(1)], 1)
    const findAll = jest
      .fn()
      .mockResolvedValueOnce(toFindResult(snapshot.documents))
      .mockResolvedValueOnce(toFindResult(snapshot.templates))
      .mockResolvedValueOnce(toFindResult(snapshot.counters))
    const client: Pick<TxOperations, 'findAll'> = { findAll }
    await inspectDocumentCleanup(client, parseDocumentCleanupSelection('SOP-1'))
    expect(findAll).toHaveBeenCalledWith(documents.class.Document, {})
    expect(findAll).toHaveBeenCalledWith(documents.mixin.DocumentTemplate, {})
    expect(findAll).toHaveBeenCalledTimes(3)
    expect(snapshot.templates[0]._id).toBe(TEMPLATE)
  })
})

describe('Document cleanup renumbering analysis', () => {
  it('shifts retained documents into the numbers freed below them', () => {
    const snapshot = snapshotFixture(
      [1, 2, 3].map((number) =>
        documentFixture(number, { state: number === 3 ? DocumentState.Effective : DocumentState.Deleted })
      ),
      3
    )
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-1,SOP-2'))
    expect(report.issues).toEqual([])
    expect(report.renumberingIssues).toEqual([])
    expect(report.renumbering).toEqual([
      expect.objectContaining({
        id: 'document-3',
        oldSeqNumber: 3,
        newSeqNumber: 1,
        oldCode: 'SOP-3',
        newCode: 'SOP-1'
      })
    ])
    const sequence = report.numbering.find((entry) => entry.kind === 'document-sequence')
    const prefix = report.numbering.find((entry) => entry.kind === 'code-prefix')
    expect(sequence?.renumberedMaximum).toBe(1)
    expect(prefix?.renumberedMaximum).toBe(1)
  })

  it('closes only the numbers freed by the cleanup and keeps earlier gaps', () => {
    // SOP-2 was never used; removing SOP-3 shifts SOP-4 and SOP-5 by one, not by two.
    const snapshot = snapshotFixture(
      [1, 3, 4, 5].map((number) => documentFixture(number)),
      5
    )
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-3'))
    expect(report.renumbering.map((entry) => [entry.oldCode, entry.newCode])).toEqual([
      ['SOP-4', 'SOP-3'],
      ['SOP-5', 'SOP-4']
    ])
  })

  it('moves all versions of a document together and leaves documents below the freed numbers alone', () => {
    const v10 = documentFixture(3)
    const v11 = documentFixture(3, { _id: 'document-3-v11' as Ref<Document>, minor: 1 })
    const snapshot = snapshotFixture([documentFixture(1), documentFixture(2), v10, v11], 3)
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-2'))
    expect(report.renumbering.map((entry) => [entry.id, entry.newCode])).toEqual([
      ['document-3', 'SOP-2'],
      ['document-3-v11', 'SOP-2']
    ])
    expect(report.renumberingIssues).toEqual([])
  })

  it('keeps a code entered by hand and only changes the number', () => {
    const snapshot = snapshotFixture([documentFixture(1), documentFixture(2, { code: 'QUALITY-MANUAL' })], 2)
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-1'))
    expect(report.renumbering).toEqual([
      expect.objectContaining({
        oldSeqNumber: 2,
        newSeqNumber: 1,
        oldCode: 'QUALITY-MANUAL',
        newCode: 'QUALITY-MANUAL'
      })
    ])
  })

  it('reports a new code already held by a retained document of another template', () => {
    const other = documentFixture(1, {
      _id: 'other-template-doc' as Ref<Document>,
      template: 'template-two' as Ref<DocumentTemplate>
    })
    const snapshot = snapshotFixture([documentFixture(1), documentFixture(2), other], 2)
    snapshot.templates.push(templateFixture(1, 'template-two' as Ref<DocumentTemplate>))
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection(undefined, 'document-1'))
    expect(report.issues).toEqual([])
    expect(report.renumberingIssues).toEqual([
      'Renumbering SOP-2 to SOP-1 conflicts with retained other-template-doc (SOP-1)'
    ])
  })

  it('does not renumber when only the tail is removed', () => {
    const snapshot = snapshotFixture(
      [1, 2, 3].map((number) => documentFixture(number)),
      3
    )
    const report = analyzeDocumentCleanup(snapshot, parseDocumentCleanupSelection('SOP-3'))
    expect(report.renumbering).toEqual([])
    expect(report.numbering[0].renumberedMaximum).toBe(2)
  })
})
