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

import { LRUCache } from 'lru-cache'

import { AIControl, WARMUP_CLOSE_MS, WARMUP_DEDUP_MS } from '../controller'

// The controller imports the whole LLM stack; none of it is used by the workspace lifecycle under test.
jest.mock('../services', () => ({ DefaultLLMService: jest.fn() }))
jest.mock('../services/llmService', () => ({ LoggingLLMService: jest.fn() }))
jest.mock('../providers', () => ({ createProviders: jest.fn() }))
jest.mock('../tools', () => ({ registerLlmTools: jest.fn() }))
jest.mock('../tools/llmTool', () => ({ createLlmTool: jest.fn() }))
jest.mock('../storage', () => ({ BlobMemoryStorage: jest.fn() }))
jest.mock('../workspace/workspaceClient', () => ({ WorkspaceClient: jest.fn() }))

jest.mock('../config', () => ({
  __esModule: true,
  default: {
    Llm: [],
    CollaboratorURL: '',
    LoveEndpoint: ''
  }
}))

const workspace = '00000000-0000-4000-8000-000000000001' as any
const CLOSE_INTERVAL_MS = 10 * 60 * 1000

interface FakeClient {
  clientPromise: Promise<any>
  canClose: () => boolean
  close: jest.Mock
}

function createFakeClient (clientPromise: Promise<any> = Promise.resolve({})): FakeClient {
  return {
    clientPromise,
    canClose: () => true,
    close: jest.fn(async () => {})
  }
}

function createControl (createClient: () => FakeClient | undefined = () => createFakeClient()): {
  control: AIControl
  createWorkspaceClient: jest.Mock
  workspaces: Map<string, FakeClient>
} {
  const control: any = Object.create(AIControl.prototype)
  const workspaces = new Map<string, FakeClient>()
  const createWorkspaceClient = jest.fn(async () => createClient())
  Object.assign(control, {
    workspaces,
    closeWorkspaceTimeouts: new Map(),
    connectingWorkspaces: new Map(),
    warmedUpWorkspaces: new LRUCache({ max: 100, ttl: WARMUP_DEDUP_MS }),
    createWorkspaceClient
  })
  return { control, createWorkspaceClient, workspaces }
}

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('AIControl.warmup', () => {
  it('opens a workspace only once for repeated Up events', async () => {
    const { control, createWorkspaceClient } = createControl()

    await control.warmup(workspace)
    await control.warmup(workspace)
    await control.warmup(workspace)

    expect(createWorkspaceClient).toHaveBeenCalledTimes(1)
  })

  it('resolves only after the workspace client is fully initialized', async () => {
    let resolveInit: (value: any) => void = () => {}
    const { control } = createControl(() => createFakeClient(new Promise((resolve) => (resolveInit = resolve))))

    let done = false
    const warmup = control.warmup(workspace).then(() => {
      done = true
    })
    await jest.advanceTimersByTimeAsync(0)
    expect(done).toBe(false)

    resolveInit({})
    await warmup
    expect(done).toBe(true)
  })

  it('releases a client opened only for warmup after a short delay', async () => {
    const { control, workspaces } = createControl()

    await control.warmup(workspace)
    const client = workspaces.get(workspace)
    expect(client).toBeDefined()

    await jest.advanceTimersByTimeAsync(WARMUP_CLOSE_MS)

    expect(client?.close).toHaveBeenCalledTimes(1)
    expect(workspaces.has(workspace)).toBe(false)
  })

  it('keeps the normal lifetime when a real request uses the warmed-up client', async () => {
    const { control, createWorkspaceClient, workspaces } = createControl()

    await control.warmup(workspace)
    await control.getWorkspaceClient(workspace)
    const client = workspaces.get(workspace)

    await jest.advanceTimersByTimeAsync(WARMUP_CLOSE_MS)
    expect(client?.close).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(CLOSE_INTERVAL_MS)
    expect(client?.close).toHaveBeenCalledTimes(1)
    expect(createWorkspaceClient).toHaveBeenCalledTimes(1)
  })

  it('does not shorten the lifetime of a client opened by a real request', async () => {
    const { control, createWorkspaceClient, workspaces } = createControl()

    await control.getWorkspaceClient(workspace)
    const client = workspaces.get(workspace)
    await control.warmup(workspace)

    await jest.advanceTimersByTimeAsync(WARMUP_CLOSE_MS)
    expect(client?.close).not.toHaveBeenCalled()
    expect(createWorkspaceClient).toHaveBeenCalledTimes(1)
  })

  it('drops a client whose initialization failed and retries on the next event', async () => {
    let attempt = 0
    const { control, createWorkspaceClient, workspaces } = createControl(() => {
      attempt++
      return createFakeClient(attempt === 1 ? Promise.reject(new Error('transactor unavailable')) : Promise.resolve({}))
    })

    await expect(control.warmup(workspace)).rejects.toThrow('transactor unavailable')
    expect(workspaces.has(workspace)).toBe(false)

    await control.warmup(workspace)
    expect(createWorkspaceClient).toHaveBeenCalledTimes(2)
    expect(workspaces.has(workspace)).toBe(true)
  })

  it('does not mark a workspace as warmed up when a concurrent init fails', async () => {
    let attempt = 0
    let rejectInit: (err: Error) => void = () => {}
    const { control, createWorkspaceClient } = createControl(() => {
      attempt++
      return createFakeClient(
        attempt === 1 ? new Promise((resolve, reject) => (rejectInit = reject)) : Promise.resolve({})
      )
    })

    const request = control.getWorkspaceClient(workspace)
    const warmup = control.warmup(workspace)
    // Like real callers, the request awaits the client initialization itself.
    const requestInit = (await request)?.clientPromise.catch(() => undefined)
    rejectInit(new Error('transactor unavailable'))
    await requestInit
    await expect(warmup).rejects.toThrow('transactor unavailable')

    await control.warmup(workspace)
    expect(createWorkspaceClient).toHaveBeenCalledTimes(2)
  })
})
