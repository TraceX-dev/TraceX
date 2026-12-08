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

import { nextSlowDown, SLOW_DOWN_MAX_MS } from '../rateLimit'

const limit = 1500

describe('nextSlowDown', () => {
  it('stays at zero while the budget is healthy', () => {
    expect(nextSlowDown(0, { remaining: 1400, limit })).toBe(0)
    expect(nextSlowDown(0, { remaining: 50, limit })).toBe(0)
  })

  it('starts delaying when the budget is almost exhausted', () => {
    expect(nextSlowDown(0, { remaining: 49, limit })).toBe(51)
    expect(nextSlowDown(51, { remaining: 10, limit })).toBe(52)
  })

  it('never grows above the maximum', () => {
    let delay = 0
    for (let i = 0; i < 10000; i++) {
      delay = nextSlowDown(delay, { remaining: 0, limit })
    }
    expect(delay).toBe(SLOW_DOWN_MAX_MS)
  })

  it('goes back to zero in a few responses once the budget recovers', () => {
    let delay = SLOW_DOWN_MAX_MS
    let responses = 0
    while (delay > 0 && responses < 100) {
      delay = nextSlowDown(delay, { remaining: 1000, limit })
      responses++
    }
    expect(delay).toBe(0)
    expect(responses).toBeLessThanOrEqual(10)
  })

  it('goes down slowly while the budget is between low and recovered', () => {
    expect(nextSlowDown(100, { remaining: 200, limit })).toBe(99)
    expect(nextSlowDown(0, { remaining: 200, limit })).toBe(0)
  })

  it('handles limits smaller than the low watermark', () => {
    // limit / 3 = 10: delay only below 10 remaining, recover from 10 up
    expect(nextSlowDown(0, { remaining: 20, limit: 30 })).toBe(0)
    expect(nextSlowDown(0, { remaining: 5, limit: 30 })).toBe(51)
    expect(nextSlowDown(60, { remaining: 10, limit: 30 })).toBe(30)
  })
})
