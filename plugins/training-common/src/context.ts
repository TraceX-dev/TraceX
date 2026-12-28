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

import { type Employee } from '@hcengineering/contact'
import {
  type Doc,
  type Hierarchy,
  type ModelDb,
  type Permission,
  type Ref,
  type Role,
  type RolesAssignment,
  type TxOperations,
  type TypedSpace
} from '@hcengineering/core'

export interface TrainingAccess {
  employee: Ref<Employee>
  hasPermission: (permission: Ref<Permission>, space: Ref<TypedSpace>) => boolean
  roles?: Role[]
  assignments?: RolesAssignment
}

export interface TrainingContext {
  client: TxOperations
  hierarchy: Hierarchy
  model: ModelDb
}

export interface TrainingWriteOptions {
  guard?: (doc: Doc) => void
}

export function trainingContextOf (
  client: TxOperations & { getHierarchy: () => Hierarchy, getModel: () => ModelDb }
): TrainingContext {
  return {
    client,
    hierarchy: client.getHierarchy(),
    model: client.getModel()
  }
}

export function hasPermission (access: TrainingAccess, permission: Ref<Permission>, space: Ref<TypedSpace>): boolean {
  return access.hasPermission(permission, space)
}
