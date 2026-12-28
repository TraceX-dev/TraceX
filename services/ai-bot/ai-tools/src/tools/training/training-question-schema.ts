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

import { Type } from 'typebox'
export type { QuestionContent } from '@hcengineering/training-common'

export const QuestionContentSchema = Type.Union(
  [
    Type.Object(
      {
        kind: Type.Enum(['single_choice'], { description: 'Single-choice question kind.' }),
        title: Type.String({ minLength: 1, description: 'Question title.' }),
        options: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: 'Choices in display order.' }),
        correctIndex: Type.Number({ minimum: 0, multipleOf: 1, description: 'Zero-based index of the correct option.' })
      },
      { additionalProperties: false }
    ),
    Type.Object(
      {
        kind: Type.Enum(['multiple_choice'], { description: 'Multiple-choice question kind.' }),
        title: Type.String({ minLength: 1, description: 'Question title.' }),
        options: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: 'Choices in display order.' }),
        correctIndices: Type.Array(Type.Number({ minimum: 0, multipleOf: 1 }), {
          minItems: 1,
          uniqueItems: true,
          description: 'Zero-based indices of all correct options.'
        })
      },
      { additionalProperties: false }
    ),
    Type.Object(
      {
        kind: Type.Enum(['ordering'], { description: 'Ordering question kind.' }),
        title: Type.String({ minLength: 1, description: 'Question title.' }),
        options: Type.Array(Type.String({ minLength: 1 }), {
          minItems: 1,
          description: 'Choices in initial display order.'
        }),
        correctOrder: Type.Array(Type.Number({ minimum: 0, multipleOf: 1 }), {
          minItems: 1,
          uniqueItems: true,
          description: 'Zero-based option indices in their correct sequence.'
        })
      },
      { additionalProperties: false }
    )
  ],
  { description: 'Assessment question and answer key content.' }
)
