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

import {
  compileIdentifierFormat,
  formulaType,
  type Class,
  type Doc,
  type IdentifierFormat,
  type TxOperations
} from '@hcengineering/core'
import { CardTypeError } from './type-access'

export interface IdentifierFormatInput {
  template: string
  groupBy?: string[]
}

export const IDENTIFIER_FORMAT_PROPERTIES = {
  template: {
    type: 'string',
    minLength: 1,
    maxLength: 512,
    description:
      'Native identifier template with one counter. Use CH-{counter} for CH-1. ' +
      'In examples such as CH-XXX, each X usually represents a digit. Use CH-{counter:3} for CH-001.'
  },
  groupBy: {
    type: 'array',
    items: { type: 'string', minLength: 1 },
    uniqueItems: true,
    maxItems: 16,
    description: 'Stored field keys that define separate numbering series. Empty uses one series for the field.'
  }
}

export const IDENTIFIER_FORMAT_SCHEMA = {
  type: 'object',
  properties: IDENTIFIER_FORMAT_PROPERTIES,
  required: ['template', 'groupBy']
}

/** Compiles the same native format the workspace uses to assign identifiers. */
export function resolveIdentifierFormat (
  client: TxOperations,
  owner: Class<Doc>,
  input: IdentifierFormatInput
): IdentifierFormat {
  const format: IdentifierFormat = { template: input.template, groupBy: [...(input.groupBy ?? [])].sort() }
  const hierarchy = client.getHierarchy()
  try {
    compileIdentifierFormat(format, (key) => {
      if (key === '_class') return true
      const field = hierarchy.findAttribute(owner._id, key)
      return field !== undefined && formulaType(field.type) !== undefined
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid identifier format.'
    throw new CardTypeError('invalid_identifier_format', message)
  }
  return format
}
