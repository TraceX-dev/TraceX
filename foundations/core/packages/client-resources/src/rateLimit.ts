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

import { type RateLimitInfo } from '@hcengineering/rpc'

/** Remaining requests below which requests get delayed. */
export const SLOW_DOWN_REMAINING = 50

/** Initial delay, ms. */
export const SLOW_DOWN_INITIAL_MS = 50

/** Maximum delay, ms. */
export const SLOW_DOWN_MAX_MS = 500

/**
 * Delay before the next request, from the rate limit reported by the server.
 * Grows while the budget is almost exhausted, halves once a third of it is free, otherwise decays by 1 ms.
 * It must reach zero again: the connection lives as long as the application.
 */
export function nextSlowDown (current: number, rateLimit: Pick<RateLimitInfo, 'remaining' | 'limit'>): number {
  const { remaining, limit } = rateLimit
  const recovered = limit / 3
  if (remaining < Math.min(SLOW_DOWN_REMAINING, recovered)) {
    const grown = (current < SLOW_DOWN_INITIAL_MS ? current + SLOW_DOWN_INITIAL_MS : current) + 1
    return Math.min(grown, SLOW_DOWN_MAX_MS)
  }
  if (current <= 0) {
    return 0
  }
  if (remaining >= recovered) {
    return Math.floor(current / 2)
  }
  return current - 1
}
