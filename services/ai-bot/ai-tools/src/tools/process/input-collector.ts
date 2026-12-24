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

import type {
  InvalidProcessInput,
  PlannedField,
  ProcessInputDescriptor,
  ProcessInputsFailure,
  TransitionPlanResult
} from './input-types'

export class InputCollector {
  readonly usedKeys = new Set<string>()
  readonly knownKeys = new Set<string>()
  readonly fields: ProcessInputDescriptor[] = []
  readonly planned: PlannedField[] = []
  missing: string[] = []
  invalid: InvalidProcessInput[] = []

  constructor (readonly supplied: Record<string, unknown>) {}

  assignKey (candidate: string | undefined, fallback: string): string {
    let key = candidate
    if (key !== undefined && key.trim() !== '' && !this.usedKeys.has(key)) {
      this.usedKeys.add(key)
      this.knownKeys.add(key)
      return key
    }
    key = fallback
    let suffix = 1
    while (key === '' || this.usedKeys.has(key)) {
      key = `${fallback}_${suffix++}`
    }
    this.usedKeys.add(key)
    this.knownKeys.add(key)
    return key
  }

  addField (
    key: string,
    descriptor: Omit<ProcessInputDescriptor, 'key'>,
    field: Omit<PlannedField, 'key' | 'descriptor'>
  ): PlannedField {
    const planned: PlannedField = {
      key,
      descriptor: { ...descriptor, key },
      ...field
    }
    this.planned.push(planned)
    this.fields.push(planned.descriptor)
    return planned
  }

  unusedKeys (): string[] {
    return Object.keys(this.supplied).filter((key) => !this.knownKeys.has(key))
  }

  failure (includeUnused = false): ProcessInputsFailure {
    const invalid = [...this.invalid]
    if (includeUnused) {
      for (const key of this.unusedKeys()) {
        invalid.push({ key, reason: 'not_requested', message: 'This input key is not requested by the action.' })
      }
    }
    return { ok: false, inputs: this.fields, missing: this.missing, invalid }
  }
}

export function finishPlan (collector: InputCollector, result: TransitionPlanResult): TransitionPlanResult {
  if (result.ok && collector.unusedKeys().length > 0) return collector.failure(true)
  return result
}

export function collectUnusedInputKeys (collector: InputCollector): string[] {
  return Object.keys(collector.supplied).filter((key) => !collector.knownKeys.has(key))
}
