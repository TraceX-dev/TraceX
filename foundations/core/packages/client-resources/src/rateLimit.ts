//
// Copyright © 2026 Hardcore Engineering Inc.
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

/** Remaining requests below which the client starts to delay its own requests. */
export const SLOW_DOWN_REMAINING = 50

/** First delay applied when the budget gets low, in milliseconds. */
export const SLOW_DOWN_INITIAL_MS = 50

/** Upper bound for the per-request delay, in milliseconds. */
export const SLOW_DOWN_MAX_MS = 500

/**
 * Calculates the delay to apply before the next request, from the rate limit state
 * reported with a server response.
 *
 * - budget almost exhausted: the delay grows, up to SLOW_DOWN_MAX_MS;
 * - at least a third of the budget is free again: the delay is halved, so it is gone in a few responses;
 * - in between: the delay goes down by a millisecond per response.
 *
 * The delay has to go back to zero once the budget recovers: the connection lives as long as
 * the application does, so a delay that only grows slows every request down until a restart.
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
