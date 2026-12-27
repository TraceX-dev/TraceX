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

import { type PlatformContext } from '@hcengineering/ai-core'
import { type ApplyOperations, type Doc } from '@hcengineering/core'
import { type Training } from '@hcengineering/training'
import { requireCondition, trainingSummary, type TrainingSummary } from '@hcengineering/training-common'
import { collaborativeMarkupToHtml } from '../shared/collaborative-content'

export function beginWrite (ctx: PlatformContext, doc: Training, expectedModifiedOn: number): ApplyOperations {
  requireCondition(doc.modifiedOn === expectedModifiedOn, 'Training changed; reload it before retrying', 'conflict')
  const tx = ctx.client.apply(`training-tools:${doc.space}:${doc.code}`)
  tx.match(doc._class, {
    _id: doc._id,
    space: doc.space,
    owner: doc.owner,
    state: doc.state,
    modifiedOn: expectedModifiedOn
  })
  return tx
}

export function guardDocument (tx: ApplyOperations, doc: Doc, expectedModifiedOn = doc.modifiedOn): void {
  requireCondition(doc.modifiedOn === expectedModifiedOn, 'Document changed; reload it before retrying', 'conflict')
  tx.match(doc._class, { _id: doc._id, modifiedOn: expectedModifiedOn })
}

export async function commit (tx: ApplyOperations): Promise<void> {
  const result = await tx.commit()
  requireCondition(result.result, 'Concurrent change; reload before retrying', 'conflict')
}

export interface TrainingDetails extends TrainingSummary {
  descriptionHtml: string
  passingScore: number
  releasedOn: Training['releasedOn']
  releasedBy: Training['releasedBy']
}

export function trainingDetails (doc: Training): TrainingDetails {
  return {
    ...trainingSummary(doc),
    descriptionHtml: collaborativeMarkupToHtml(doc.description),
    passingScore: doc.passingScore,
    releasedOn: doc.releasedOn,
    releasedBy: doc.releasedBy
  }
}
