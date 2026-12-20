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

import core, { type CustomSequence, type PersonId, type Ref } from '@hcengineering/core'
import documents, {
  DOCUMENT_SEQUENCE_NAMESPACE,
  DOCUMENT_SEQUENCE_KEY,
  DocumentState,
  type Document,
  type DocumentSpace,
  type DocumentTemplate
} from '@hcengineering/controlled-documents'
import { type DocumentCleanupSnapshot } from './document-cleanup'

export const TEMPLATE = 'template-one' as Ref<DocumentTemplate>

export function documentFixture (number: number, patch: Partial<Document> = {}): Document {
  const document: Document = {
    _id: `document-${number}` as Ref<Document>,
    _class: documents.class.Document,
    space: 'space-one' as Ref<DocumentSpace>,
    modifiedOn: 1,
    modifiedBy: 'test-user' as PersonId,
    template: TEMPLATE,
    title: `Document ${number}`,
    code: `SOP-${number}`,
    prefix: 'SOP',
    seqNumber: number,
    major: 1,
    minor: 0,
    state: DocumentState.Deleted,
    content: null,
    commentSequence: 0,
    ...patch
  }
  return document
}

export function templateFixture (sequence: number, id = TEMPLATE, prefix = 'SOP'): DocumentTemplate {
  const template: DocumentTemplate = {
    ...documentFixture(1, { template: undefined, code: 'TMPL-1' }),
    _id: id,
    sequence,
    docPrefix: prefix
  }
  return template
}

export function counterFixture (
  sequence: number,
  namespace = DOCUMENT_SEQUENCE_NAMESPACE,
  scope: string = TEMPLATE,
  prefix = DOCUMENT_SEQUENCE_KEY
): CustomSequence {
  const counter: CustomSequence = {
    _id: `${namespace}:${scope}:${prefix}` as Ref<CustomSequence>,
    _class: core.class.CustomSequence,
    space: core.space.Workspace,
    modifiedOn: 1,
    modifiedBy: 'test-user' as PersonId,
    attachedTo: core.class.CustomSequence,
    namespace,
    scope,
    prefix,
    sequence
  }
  return counter
}

export function snapshotFixture (records: Document[], sequence: number): DocumentCleanupSnapshot {
  const snapshot: DocumentCleanupSnapshot = {
    documents: records,
    templates: [templateFixture(sequence)],
    counters: [counterFixture(sequence)]
  }
  return snapshot
}
