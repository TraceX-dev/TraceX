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

import type { Tx } from '@hcengineering/core'

const recalculations = new WeakSet<Tx>()

/** Marks a server-local recalculation request or its resulting write. */
export function markFieldRecalculation (tx: Tx): void {
  recalculations.add(tx)
}

export function isFieldRecalculation (tx: Tx): boolean {
  return recalculations.has(tx)
}
