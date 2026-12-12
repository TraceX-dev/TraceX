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

import { getPlatformQueue } from '@hcengineering/kafka'
import { QueueTopic, QueueWorkspaceEvent } from '@hcengineering/server-core'

import { startQueue } from '../queue'

jest.mock('@hcengineering/kafka', () => ({ getPlatformQueue: jest.fn() }))
jest.mock('../controller', () => ({ AIControl: jest.fn() }))
jest.mock('../config', () => ({
  __esModule: true,
  default: { ServiceID: 'ai-bot-service', QueueRegion: '' }
}))

const workspace = '00000000-0000-4000-8000-000000000001'

type Handler = (ctx: any, message: any, control: any) => Promise<void>

function createCtx (): any {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

async function startWithMocks (aiControl: Record<string, jest.Mock>): Promise<{
  handlers: Map<string, Handler>
  createConsumer: jest.Mock
}> {
  const handlers = new Map<string, Handler>()
  const createConsumer = jest.fn((ctx: any, topic: string, groupId: string, onMessage: Handler) => {
    handlers.set(topic, onMessage)
    return { close: jest.fn() }
  })
  ;(getPlatformQueue as jest.Mock).mockReturnValue({ createConsumer, shutdown: jest.fn() })

  await startQueue(createCtx(), aiControl as any)
  return { handlers, createConsumer }
}

function workspaceMessage (type: QueueWorkspaceEvent): any {
  return { workspace, value: { type } }
}

function createControl (): { heartbeat: jest.Mock } {
  return { heartbeat: jest.fn(async () => {}) }
}

afterEach(() => {
  jest.useRealTimers()
  jest.clearAllMocks()
})

describe('ai-bot workspace queue handler', () => {
  it('subscribes to workspace events with the ai-bot consumer group', async () => {
    const { createConsumer } = await startWithMocks({ warmup: jest.fn() })

    expect(createConsumer).toHaveBeenCalledWith(expect.anything(), QueueTopic.Workspace, 'ai-bot', expect.any(Function))
  })

  it('warms up the workspace on an Up event instead of keeping a long-lived connection', async () => {
    const aiControl = { warmup: jest.fn(async () => {}), connect: jest.fn(async () => {}) }
    const { handlers } = await startWithMocks(aiControl)

    await handlers.get(QueueTopic.Workspace)?.(createCtx(), workspaceMessage(QueueWorkspaceEvent.Up), createControl())

    expect(aiControl.warmup).toHaveBeenCalledTimes(1)
    expect(aiControl.warmup).toHaveBeenCalledWith(workspace)
    expect(aiControl.connect).not.toHaveBeenCalled()
  })

  it.each([QueueWorkspaceEvent.Down, QueueWorkspaceEvent.Upgraded, QueueWorkspaceEvent.Deleted])(
    'ignores %s events',
    async (type) => {
      const aiControl = { warmup: jest.fn(async () => {}) }
      const { handlers } = await startWithMocks(aiControl)

      await handlers.get(QueueTopic.Workspace)?.(createCtx(), workspaceMessage(type), createControl())

      expect(aiControl.warmup).not.toHaveBeenCalled()
    }
  )

  it('waits for the warmup to finish before acknowledging the message', async () => {
    let finishWarmup: () => void = () => {}
    const aiControl = {
      warmup: jest.fn(async () => {
        await new Promise<void>((resolve) => (finishWarmup = resolve))
      })
    }
    const { handlers } = await startWithMocks(aiControl)

    let handled = false
    const handling = handlers
      .get(QueueTopic.Workspace)?.(createCtx(), workspaceMessage(QueueWorkspaceEvent.Up), createControl())
      .then(() => {
        handled = true
      })
    await Promise.resolve()
    expect(handled).toBe(false)

    finishWarmup()
    await handling
    expect(handled).toBe(true)
  })

  it('sends heartbeats while a slow warmup runs and stops afterwards', async () => {
    jest.useFakeTimers()
    let finishWarmup: () => void = () => {}
    const aiControl = {
      warmup: jest.fn(async () => {
        await new Promise<void>((resolve) => (finishWarmup = resolve))
      })
    }
    const { handlers } = await startWithMocks(aiControl)
    const control = createControl()

    const handling = handlers.get(QueueTopic.Workspace)?.(
      createCtx(),
      workspaceMessage(QueueWorkspaceEvent.Up),
      control
    )

    await jest.advanceTimersByTimeAsync(12000)
    expect(control.heartbeat).toHaveBeenCalledTimes(2)

    finishWarmup()
    await handling
    await jest.advanceTimersByTimeAsync(20000)
    expect(control.heartbeat).toHaveBeenCalledTimes(2)
  })

  it('logs a failed warmup without failing the message, so it is not retried in a loop', async () => {
    const aiControl = { warmup: jest.fn(async () => await Promise.reject(new Error('transactor unavailable'))) }
    const { handlers } = await startWithMocks(aiControl)
    const ctx = createCtx()

    await expect(
      handlers.get(QueueTopic.Workspace)?.(ctx, workspaceMessage(QueueWorkspaceEvent.Up), createControl())
    ).resolves.toBeUndefined()

    expect(ctx.error).toHaveBeenCalledWith('failed to handle workspace event', { error: 'transactor unavailable' })
  })
})
