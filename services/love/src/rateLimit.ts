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

import { createHash } from 'crypto'
import type { NextFunction, Request, Response } from 'express'

/** Fixed-window request counter per key, kept in memory of one service instance. */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number, count: number }>()

  constructor (
    readonly limit: number,
    readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  /** Count a request for the key; false when the key is over its limit in the current window. */
  take (key: string): boolean {
    const now = this.now()
    if (this.windows.size > 10000) this.sweep(now)

    const window = this.windows.get(key)
    if (window === undefined || now - window.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 })
      return true
    }
    window.count++
    return window.count <= this.limit
  }

  private sweep (now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key)
    }
  }
}

/**
 * Limit requests per guest link. Only tokens that pass `isValid` are counted: a request with a forged
 * token is left to the handler to refuse, so it neither takes a place in memory nor spends the limit
 * of a real link. The key is a hash of the token, so the token itself is not kept.
 */
export function limitByGuestToken (limiter: RateLimiter, isValid: (token: string) => boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = req.body?.token
    if (typeof token !== 'string' || !isValid(token)) {
      next()
      return
    }
    const key = createHash('sha256').update(token).digest('hex')
    if (!limiter.take(key)) {
      res.status(429).send({ error: 'Too many requests' })
      return
    }
    next()
  }
}
