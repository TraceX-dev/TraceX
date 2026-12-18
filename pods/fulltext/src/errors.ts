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

const unavailableErrors = new Set(['ConnectionError', 'NoLivingConnectionsError'])

/**
 * Fulltext storage itself is not reachable: nothing could be indexed for any workspace,
 * so it is worth to wait for it instead of giving up on a message.
 */
export function isFulltextUnavailable (err: unknown): boolean {
  let current: any = err
  for (let depth = 0; depth < 5 && current != null; depth++) {
    if (unavailableErrors.has(current.name)) return true
    current = current.cause
  }
  return false
}
