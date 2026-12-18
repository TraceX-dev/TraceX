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

import { MeasureMetricsContext } from '@hcengineering/core'
import { type AddressInfo } from 'net'
import { performance } from 'perf_hooks'
import { setTimeout as sleep } from 'timers/promises'
import WebSocket, { WebSocketServer } from 'ws'

import { createWebsocketClientSocket } from '../server_http'

// A client that stops reading while a large response is in flight keeps the socket in
// backpressure. Whoever waits for that socket must not burn CPU while waiting.
describe('websocket backpressure', () => {
  const ctx = new MeasureMetricsContext('test', {})
  const data = { remoteAddress: '', userAgent: '', language: '', account: '', mode: '', model: '' }
  // More than loopback kernel buffers can absorb, so the data stays queued in the server socket.
  const big = 'x'.repeat(32 * 1024 * 1024)

  async function connect (): Promise<{ wss: WebSocketServer, server: WebSocket, client: WebSocket }> {
    const wss = new WebSocketServer({ port: 0, perMessageDeflate: false })
    await new Promise((resolve) => wss.once('listening', resolve))
    const serverSide = new Promise<WebSocket>((resolve) => wss.once('connection', resolve))
    const client = new WebSocket(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`)
    await new Promise((resolve) => client.once('open', resolve))
    return { wss, server: await serverSide, client }
  }

  it('waits for a slow client without spinning the event loop', async () => {
    const { wss, server, client } = await connect()
    try {
      const cs = createWebsocketClientSocket(server, data)
      const messages: number[] = []
      client.on('message', (msg: Buffer) => messages.push(msg.length))

      // The client stops reading: the response fills the kernel buffers and stays queued.
      ;(client as any)._socket.pause()
      const sent = cs.send(ctx, { id: 1, result: big }, false, false)
      await sleep(500)
      expect(cs.isBackpressure()).toBe(true)

      // Two more requests arrive meanwhile and wait for the socket, as handleRequest does.
      let released = 0
      const waiters = [cs.backpressure(ctx), cs.backpressure(ctx)].map(async (p) => {
        await p
        released++
      })

      // Share of time the event loop was busy: ~1 for a busy loop, ~0 when waiting for 'drain'.
      const before = performance.eventLoopUtilization()
      await sleep(1500)
      const busy = performance.eventLoopUtilization(before).utilization

      expect(released).toBe(0)
      expect(cs.isBackpressure()).toBe(true)
      expect(busy).toBeLessThan(0.5)

      // Once the client reads again, the waiters are released and the response is delivered.
      ;(client as any)._socket.resume()
      await Promise.all([sent, ...waiters])
      expect(released).toBe(2)
      expect(cs.isBackpressure()).toBe(false)
      while (messages.length === 0) await sleep(10)
      expect(messages[0]).toBeGreaterThan(big.length)
    } finally {
      client.terminate()
      wss.close()
    }
  }, 30000)

  it('hands queued responses to the socket one at a time and in order', async () => {
    const { wss, server, client } = await connect()
    try {
      const cs = createWebsocketClientSocket(server, data)
      const ids: number[] = []
      client.on('message', (msg: Buffer) => ids.push(JSON.parse(msg.toString()).id))

      ;(client as any)._socket.pause()
      const first = cs.send(ctx, { id: 1, result: big }, false, false)
      await sleep(500)

      // Record how much is still queued in the socket each time a message is handed to it.
      const buffered: number[] = []
      const send = server.send.bind(server)
      ;(server as any).send = (...args: any[]): void => {
        buffered.push(server.bufferedAmount)
        ;(send as any)(...args)
      }
      const payload = 'y'.repeat(2 * 1024 * 1024)
      const queued = [2, 3, 4, 5, 6, 7].map(async (id) => {
        await cs.send(ctx, { id, result: payload }, false, false)
      })
      await sleep(200)
      expect(buffered.length).toBe(0) // all of them wait for the first response

      ;(client as any)._socket.resume()
      await Promise.all([first, ...queued])
      expect(buffered.length).toBe(6)
      // Each message saw the previous ones flushed, not piled up in the socket buffer.
      expect(Math.max(...buffered)).toBeLessThan(100 * 1024 + 1)
      while (ids.length < 7) await sleep(10)
      expect(ids.join(',')).toBe('1,2,3,4,5,6,7')
    } finally {
      client.terminate()
      wss.close()
    }
  }, 30000)

  it('stops waiting when the client disconnects', async () => {
    const { wss, server, client } = await connect()
    try {
      const cs = createWebsocketClientSocket(server, data)
      ;(client as any)._socket.pause()
      void cs.send(ctx, { id: 1, result: big }, false, false)
      await sleep(500)
      expect(cs.isBackpressure()).toBe(true)

      const waiter = cs.backpressure(ctx)
      client.terminate()
      const result = await Promise.race([waiter.then(() => 'released'), sleep(5000).then(() => 'stuck')])
      expect(result).toBe('released')
    } finally {
      client.terminate()
      wss.close()
    }
  }, 30000)
})
