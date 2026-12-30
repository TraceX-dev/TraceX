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

import { Class, Doc, Mixin, PersonId, Ref } from './classes'

export interface VersionableDoc extends Doc {
  baseId?: Ref<Doc>
  version?: number
  isLatest?: boolean
  isEffective?: boolean
  versionCreationDisabled?: boolean
  docCreatedBy?: PersonId
  readonly?: boolean
}

export interface VersionableClass extends Class<Doc> {
  enabled: boolean
  creationManagedByProcess?: boolean
  effectiveManagedByProcess?: boolean
  excludedProperties?: string[]
  excludedRelations?: string[] // ${associationId}_${a|b}
  excludeMixins?: Ref<Mixin<Doc>>[]
}

export type VersioningErrorCode =
  | 'base_version_not_found'
  | 'versioning_disabled'
  | 'version_creation_disabled'
  | 'version_not_found'
  | 'effective_version_immutable'
  | 'multiple_effective_versions'
  | 'effective_version_not_newer'

export class VersioningError extends Error {
  constructor (
    readonly code: VersioningErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'VersioningError'
  }
}
