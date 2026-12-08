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

import { type ClientSocket, ClientSocketReadyState, pingConst, pongConst } from '@hcengineering/client'
import core, { type ClientConnection, type PersonUuid, type WorkspaceUuid } from '@hcengineering/core'
import { type RateLimitInfo } from '@hcengineering/rpc'
import { connect } from '../connection'
import { SLOW_DOWN_MAX_MS } from '../rateLimit'

const LIMIT = 1500

function rateLimit (remaining: number): RateLimitInfo {
  return { remaining, limit: LIMIT, current: LIMIT - remaining, reset: 30000 }
}

/**
 * A server on the other side of the socket: answers every request and reports the rate limit state
 * the test asks for, the same way the transactor does with every response.
 */
class RateLimitedServerSocket implements ClientSocket {
  readyState: ClientSocketReadyState = ClientSocketReadyState.CONNECTING
  onmessage?: ((this: ClientSocket, ev: MessageEvent) => any) | null = null
  onclose?: ((this: ClientSocket, ev: CloseEvent) => any) | null = null
  onopen?: ((this: ClientSocket, ev: Event) => any) | null = null
  onerror?: ((this: ClientSocket, ev: Event) => any) | null = null
  bufferedAmount?: number = 0

  /** Rate limit state reported with the next responses. */
  rateLimit: RateLimitInfo = rateLimit(LIMIT)

  /** Time each findAll request reached the socket. */
  readonly findAllReceivedAt: number[] = []

  private readonly openTimer: any

  constructor () {
    this.openTimer = setTimeout(() => {
      this.readyState = ClientSocketReadyState.OPEN
      this.onopen?.({ type: 'open' } as any)
    }, 10)
  }

  send (data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    const message = typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer)
    if (message === pingConst) {
      this.reply(pongConst)
      return
    }
    const request = JSON.parse(message)
    if (request.method === 'hello') {
      this.reply(JSON.stringify({ id: request.id, result: 'hello', binary: false, reconnect: false }))
      return
    }
    if (request.method === 'findAll') {
      this.findAllReceivedAt.push(Date.now())
    }
    this.reply(JSON.stringify({ id: request.id, result: [], rateLimit: this.rateLimit }))
  }

  close (code?: number): void {
    if (this.readyState === ClientSocketReadyState.CLOSED) {
      return
    }
    clearTimeout(this.openTimer)
    this.readyState = ClientSocketReadyState.CLOSED
    this.onclose?.({ type: 'close', code: code ?? 1000 } as any)
  }

  private reply (data: string): void {
    this.onmessage?.({ type: 'message', data } as any)
  }
}

describe('client side slow down on rate limit', () => {
  let server: RateLimitedServerSocket
  let client: ClientConnection

  beforeEach(async () => {
    server = new RateLimitedServerSocket()
    client = connect('ws://localhost:3333', () => {}, 'test-workspace' as WorkspaceUuid, 'test-user' as PersonUuid, {
      socketFactory: () => server
    })
    // Wait for the hello handshake
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

  afterEach(async () => {
    await client.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

  /** Sends a request and returns how long the client held it before it reached the socket. */
  async function requestDelay (): Promise<number> {
    const calledAt = Date.now()
    const index = server.findAllReceivedAt.length
    await client.findAll(core.class.Doc, {})
    return server.findAllReceivedAt[index] - calledAt
  }

  async function requests (count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await client.findAll(core.class.Doc, {})
    }
  }

  it('does not delay requests while the budget is healthy', async () => {
    await requests(5)
    expect(await requestDelay()).toBeLessThan(25)
  })

  it('delays requests while the budget is almost exhausted', async () => {
    server.rateLimit = rateLimit(10)
    await requests(3)
    expect(await requestDelay()).toBeGreaterThanOrEqual(45)
  })

  it('stops delaying requests once the budget recovers', async () => {
    server.rateLimit = rateLimit(10)
    await requests(3)
    expect(await requestDelay()).toBeGreaterThanOrEqual(45)

    // The window passed on the server, the budget is free again.
    server.rateLimit = rateLimit(LIMIT - 10)
    await requests(10)

    expect(await requestDelay()).toBeLessThan(25)
  })

  it('keeps the delay bounded however long the budget stays exhausted', async () => {
    server.rateLimit = rateLimit(1)
    // Sent at once, so none of them is delayed yet, but every response reports a low budget.
    await Promise.all(Array.from({ length: 1000 }, async () => await client.findAll(core.class.Doc, {})))

    const delay = await requestDelay()
    expect(delay).toBeGreaterThanOrEqual(SLOW_DOWN_MAX_MS - 50)
    expect(delay).toBeLessThan(SLOW_DOWN_MAX_MS + 250)
  })
})
