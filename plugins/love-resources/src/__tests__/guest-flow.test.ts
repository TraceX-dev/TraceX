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

import { createGuestApi, GuestApiError, type GuestApi, type GuestMeetingInfo, type GuestState } from '../guest-api'
import { GuestFlow, parseInviteFragment, type GuestView } from '../guest-flow'

type Answer<T> = T | Error | Promise<T>

const active: GuestMeetingInfo = { organization: 'Acme', meetingStatus: 'active', now: 1000, consentVersion: '1' }
const scheduled: GuestMeetingInfo = { ...active, meetingStatus: 'scheduled', scheduledOn: 5000 }
const admitted: GuestState = { status: 'admitted', token: 'room-token', wsUrl: 'wss://media' }
const never = async <T>(): Promise<T> => await new Promise<T>(() => {})

class FakeStorage {
  readonly items = new Map<string, string>()
  getItem (key: string): string | null {
    return this.items.get(key) ?? null
  }

  setItem (key: string, value: string): void {
    this.items.set(key, value)
  }

  removeItem (key: string): void {
    this.items.delete(key)
  }
}

function setup (
  answers: {
    open?: Array<Answer<GuestMeetingInfo>>
    request?: Array<Answer<{ session: string }>>
    status?: Array<Answer<GuestState>>
  },
  storage = new FakeStorage()
): {
  flow: GuestFlow
  api: jest.Mocked<GuestApi>
  connect: jest.Mock
  disconnect: jest.Mock
  storage: FakeStorage
  view: () => GuestView
  steps: string[]
} {
  const next =
    (queue: Array<Answer<any>> = []) =>
    async () => {
      const answer = queue.length > 0 ? queue.shift() : never()
      if (answer instanceof Error) throw answer
      return await answer
    }
  const api = {
    open: jest.fn<ReturnType<GuestApi['open']>, Parameters<GuestApi['open']>>(next(answers.open)),
    request: jest.fn<ReturnType<GuestApi['request']>, Parameters<GuestApi['request']>>(next(answers.request)),
    status: jest.fn<ReturnType<GuestApi['status']>, Parameters<GuestApi['status']>>(next(answers.status)),
    cancel: jest.fn<ReturnType<GuestApi['cancel']>, Parameters<GuestApi['cancel']>>(async () => {})
  }
  const connect = jest.fn(async () => {})
  const disconnect = jest.fn(async () => {})
  const steps: string[] = ['loading']
  const onChange = (it: GuestView): void => {
    if (steps[steps.length - 1] !== it.step) steps.push(it.step)
  }
  const flow = new GuestFlow({ api, storage, connect, disconnect, onChange, now: () => 1000, sleep: async () => {} })
  return { flow, api, connect, disconnect, storage, view: () => flow.view, steps }
}

async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('parseInviteFragment', () => {
  it('reads the token of a guest link', () => {
    expect(parseInviteFragment('#i=workspace.invite.secret')).toBe('workspace.invite.secret')
    expect(parseInviteFragment('#i=')).toBeUndefined()
    expect(parseInviteFragment('#other')).toBeUndefined()
    expect(parseInviteFragment('')).toBeUndefined()
  })
})

describe('GuestFlow', () => {
  it('leads a guest through the waiting room to the meeting', async () => {
    const { flow, api, connect, view, steps } = setup({
      open: [active],
      request: [{ session: 's1' }],
      status: [{ status: 'waiting' }, admitted, admitted]
    })
    await flow.start('invite')
    flow.setMedia({ camera: false, microphone: true })
    await flow.ask('  Ann  ')

    expect(steps).toEqual(['loading', 'form', 'waiting', 'connecting', 'meeting'])
    expect(api.request).toHaveBeenCalledWith({ invite: 'invite', name: 'Ann', consentVersion: '1', session: undefined })
    expect(connect).toHaveBeenCalledWith('wss://media', 'room-token', { camera: false, microphone: true })
    expect(view().meeting?.organization).toBe('Acme')
  })

  it('does not accept a page without an invite', async () => {
    const { flow, view, api } = setup({})
    await flow.start(undefined)
    expect(view().step).toBe('invalid')
    expect(api.open).not.toHaveBeenCalled()
  })

  it('tells that an invite does not work', async () => {
    const { flow, view } = setup({ open: [new GuestApiError(404, 'invalid-invite')] })
    await flow.start('invite')
    expect(view().step).toBe('invalid')
  })

  it('keeps trying while the service does not answer', async () => {
    const { flow, steps } = setup({ open: [new TypeError('network'), new GuestApiError(500), active] })
    await flow.start('invite')
    expect(steps).toEqual(['loading', 'unavailable', 'form'])
  })

  it('sends the request when a scheduled meeting starts', async () => {
    const { flow, api, view } = setup({ open: [scheduled], request: [{ session: 's1' }] })
    void flow.start('invite')
    await settle()
    expect(view().step).toBe('form')

    api.open.mockResolvedValueOnce(scheduled).mockResolvedValueOnce(active)
    void flow.ask('Ann')
    await settle()
    expect(view()).toMatchObject({ step: 'waiting', media: { camera: false, microphone: false } })
    expect(api.request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['removed', new GuestApiError(403, 'removed'), 'removed', undefined],
    ['refused a moment ago', new GuestApiError(429, 'try-later'), 'denied', undefined],
    ['revoked', new GuestApiError(404, 'invalid-invite'), 'invalid', undefined],
    ['a full waiting room', new GuestApiError(409, 'lobby-full'), 'form', 'lobby-full'],
    ['a bad name', new GuestApiError(400, 'invalid-name'), 'form', 'invalid-name'],
    ['another consent text', new GuestApiError(400, 'consent-required'), 'form', 'outdated-page'],
    ['too many requests', new GuestApiError(429, 'Too many requests'), 'form', 'too-many-requests'],
    ['no network', new TypeError('network'), 'form', 'failed']
  ])('explains a refused request: %s', async (_name, error, step, problem) => {
    const { flow, view } = setup({ open: [active], request: [error] })
    await flow.start('invite')
    await flow.ask('Ann')
    expect(view()).toMatchObject({ step, problem, busy: false })
  })

  it('shows a refusal and lets the guest ask again with the previous session', async () => {
    const { flow, api, view } = setup({
      open: [active, active],
      request: [{ session: 's1' }, { session: 's2' }],
      status: [{ status: 'denied' }, { status: 'denied' }]
    })
    await flow.start('invite')
    await flow.ask('Ann')
    expect(view()).toMatchObject({ step: 'denied', askAgainOn: 61000 })

    await flow.askAgain()
    expect(view()).toMatchObject({ step: 'form', name: 'Ann' })
    void flow.ask('Ann')
    await settle()
    expect(api.request).toHaveBeenLastCalledWith(expect.objectContaining({ session: 's1' }))
  })

  it('returns to the form when nobody answered the request', async () => {
    const { flow, view } = setup({
      open: [active, active],
      request: [{ session: 's1' }],
      status: [{ status: 'expired' }, { status: 'expired' }]
    })
    await flow.start('invite')
    await flow.ask('Ann')
    expect(view()).toMatchObject({ step: 'form', problem: 'no-answer' })
  })

  it('tells that the meeting ended while the guest waited', async () => {
    const { flow, view } = setup({
      open: [active, new GuestApiError(404, 'invalid-invite')],
      request: [{ session: 's1' }],
      status: [{ status: 'expired' }, { status: 'expired' }]
    })
    await flow.start('invite')
    await flow.ask('Ann')
    expect(view().step).toBe('finished')
  })

  it('withdraws the request', async () => {
    const { flow, api, view } = setup({ open: [active, active], request: [{ session: 's1' }] })
    await flow.start('invite')
    void flow.ask('Ann')
    await settle()
    expect(view().step).toBe('waiting')

    await flow.cancel()
    expect(api.cancel).toHaveBeenCalledWith('s1')
    expect(view().step).toBe('form')
  })

  it('ignores a decision that comes after the request is withdrawn', async () => {
    let decide: (state: GuestState) => void = () => {}
    const { flow, connect, view } = setup({
      open: [active, active],
      request: [{ session: 's1' }],
      status: [
        new Promise<GuestState>((resolve) => {
          decide = resolve
        })
      ]
    })
    await flow.start('invite')
    void flow.ask('Ann')
    await settle()
    await flow.cancel()
    decide(admitted)
    await settle()
    expect(connect).not.toHaveBeenCalled()
    expect(view().step).toBe('form')
  })

  describe('in the meeting', () => {
    async function enter (status: Array<Answer<GuestState>>): Promise<ReturnType<typeof setup>> {
      const context = setup({
        open: [active],
        request: [{ session: 's1' }],
        status: [admitted, admitted, ...status]
      })
      await context.flow.start('invite')
      await context.flow.ask('Ann')
      expect(context.view().step).toBe('meeting')
      return context
    }

    it('tells that a member removed the guest', async () => {
      const { flow, view, connect } = await enter([{ status: 'removed' }])
      await flow.disconnected('lost')
      expect(view().step).toBe('removed')
      expect(connect).toHaveBeenCalledTimes(1)
    })

    it('tells that the meeting has ended', async () => {
      const { flow, api, view } = await enter([{ status: 'expired' }])
      api.open.mockRejectedValue(new GuestApiError(404, 'invalid-invite'))
      await flow.disconnected('lost')
      expect(view().step).toBe('finished')
    })

    it('lets a disconnected guest ask again until the meeting ends', async () => {
      const { flow, api, view, steps } = await enter([{ status: 'expired' }])
      let end: () => void = () => {}
      api.open.mockResolvedValueOnce(active).mockImplementationOnce(
        async () =>
          await new Promise<GuestMeetingInfo>((_resolve, reject) => {
            end = () => {
              reject(new GuestApiError(404, 'invalid-invite'))
            }
          })
      )
      void flow.disconnected('lost')
      await settle()
      expect(view()).toMatchObject({ step: 'form', problem: 'disconnected' })

      end()
      await settle()
      expect(steps.slice(-2)).toEqual(['form', 'finished'])
    })

    it('ignores the link of the meeting the guest is in', async () => {
      const { flow, view, disconnect } = await enter([])
      await flow.openLink('invite')
      expect(view().step).toBe('meeting')
      expect(disconnect).not.toHaveBeenCalled()
    })

    it('moves to another meeting by its link and keeps the chosen devices', async () => {
      const { flow, api, view, disconnect } = await enter([])
      api.open.mockResolvedValueOnce(active)
      disconnect.mockImplementationOnce(async () => {
        expect(view().step).toBe('loading')
      })
      await flow.openLink('another')
      expect(disconnect).toHaveBeenCalledTimes(1)
      expect(api.open).toHaveBeenLastCalledWith('another')
      expect(view()).toMatchObject({ step: 'form', media: { camera: true, microphone: true } })
    })

    it('comes back after a lost connection without another admission', async () => {
      const { flow, api, view, connect } = await enter([{ ...admitted, status: 'left' }])
      await flow.disconnected('lost')
      expect(view().step).toBe('meeting')
      expect(connect).toHaveBeenCalledTimes(2)
      expect(api.request).toHaveBeenCalledTimes(1)
    })

    it('offers to return when it cannot connect', async () => {
      const { flow, view, connect } = await enter([admitted, admitted, admitted])
      connect.mockRejectedValue(new Error('no route'))
      await flow.disconnected('lost')
      expect(view()).toMatchObject({ step: 'left', problem: 'failed' })
      expect(connect).toHaveBeenCalledTimes(4)
    })

    it('does not fight with another tab for the connection', async () => {
      const { flow, view, connect } = await enter([])
      await flow.disconnected('replaced')
      expect(view().step).toBe('elsewhere')
      expect(connect).toHaveBeenCalledTimes(1)
    })

    it('leaves and returns', async () => {
      const { flow, view, disconnect } = await enter([{ ...admitted, status: 'left' }])
      await flow.leave()
      expect(view().step).toBe('left')
      expect(disconnect).toHaveBeenCalledTimes(1)
      await flow.disconnected('closed')
      expect(disconnect).toHaveBeenCalledTimes(1)
      await flow.rejoin()
      expect(view().step).toBe('meeting')
    })

    it('returns by itself after a reload that closed the connection', async () => {
      const { flow, view, storage } = await enter([])
      await flow.disconnected('closed')
      expect(view().step).toBe('left')

      const reloaded = setup({ status: [admitted] }, storage)
      await reloaded.flow.start(undefined)
      expect(reloaded.view().step).toBe('meeting')
    })

    it('tells that there is no place to return to', async () => {
      const { flow, view } = await enter([new GuestApiError(409, 'meeting-full')])
      await flow.leave()
      await flow.rejoin()
      expect(view()).toMatchObject({ step: 'left', problem: 'meeting-full' })
    })

    it('does not stay in the room when the guest leaves while connecting', async () => {
      const { flow, view, connect, disconnect } = await enter([{ ...admitted, status: 'left' }])
      let connected: () => void = () => {}
      connect.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          connected = resolve
        })
      })
      void flow.disconnected('lost')
      await settle()
      expect(view().step).toBe('connecting')
      await flow.leave()
      connected()
      await settle()
      expect(view().step).toBe('left')
      expect(disconnect).toHaveBeenCalledTimes(2)
    })
  })

  describe('after a reload', () => {
    async function storageWith (saved: object): Promise<FakeStorage> {
      const storage = new FakeStorage()
      const media = { camera: true, microphone: false }
      storage.setItem('love.guest', JSON.stringify({ invite: 'invite', name: 'Ann', media, ...saved }))
      return storage
    }

    it('continues without the invite in the address', async () => {
      const { flow, view, api } = setup({ open: [active] }, await storageWith({}))
      await flow.start(undefined)
      expect(api.open).toHaveBeenCalledWith('invite')
      expect(view()).toMatchObject({ step: 'form', name: 'Ann', media: { camera: true, microphone: false } })
    })

    it('returns to the meeting with the same devices', async () => {
      const { flow, view, connect } = setup({ status: [admitted] }, await storageWith({ session: 's1', entered: true }))
      await flow.start(undefined)
      expect(view().step).toBe('meeting')
      expect(connect).toHaveBeenCalledWith('wss://media', 'room-token', { camera: true, microphone: false })
    })

    it('does not return to a meeting the guest has left', async () => {
      const { flow, view, api } = setup({}, await storageWith({ session: 's1', entered: true, left: true }))
      await flow.start(undefined)
      expect(view().step).toBe('left')
      expect(api.status).not.toHaveBeenCalled()
    })

    it('drops the session when another invite is opened', async () => {
      const { flow, api, view } = setup({ open: [active] }, await storageWith({ session: 's1' }))
      await flow.start('another')
      expect(api.open).toHaveBeenCalledWith('another')
      expect(api.status).not.toHaveBeenCalled()
      expect(view()).toMatchObject({ step: 'form', name: 'Ann' })
    })

    it('keeps asking about a request while the service does not answer', async () => {
      const failures = Array.from({ length: 5 }, () => new TypeError('network'))
      const { flow, view, api, steps } = setup(
        { status: [...failures, { status: 'waiting' }] },
        await storageWith({ session: 's1', entered: false })
      )
      void flow.start(undefined)
      await settle()
      expect(steps).toEqual(['loading', 'unavailable', 'waiting'])
      expect(view().step).toBe('waiting')
      expect(api.open).not.toHaveBeenCalled()
    })

    it('continues the time after which the guest can ask again', async () => {
      const { flow, view } = setup(
        { status: [{ status: 'denied' }] },
        await storageWith({ session: 's1', askAgainOn: 21000 })
      )
      await flow.start(undefined)
      expect(view()).toMatchObject({ step: 'denied', askAgainOn: 21000 })
    })

    it('asks from the beginning when the session is unknown', async () => {
      const { flow, view } = setup(
        { open: [active], status: [new GuestApiError(401, 'invalid-session')] },
        await storageWith({ session: 's1' })
      )
      await flow.start(undefined)
      expect(view().step).toBe('form')
    })

    it('tells that the meeting the guest was in has ended', async () => {
      const { flow, view } = setup(
        { open: [new GuestApiError(404, 'invalid-invite')], status: [{ status: 'expired' }] },
        await storageWith({ session: 's1', entered: true })
      )
      await flow.start(undefined)
      expect(view().step).toBe('finished')
    })

    it('ignores damaged data', async () => {
      const storage = new FakeStorage()
      storage.setItem('love.guest', '{"invite":1}')
      const { flow, view } = setup({}, storage)
      await flow.start(undefined)
      expect(view().step).toBe('invalid')
    })
  })
})

describe('createGuestApi', () => {
  it('sends the session in the body and reports the reason of a refusal', async () => {
    const send = jest.fn(async () => new Response(JSON.stringify({ error: 'removed' }), { status: 403 }))
    const api = createGuestApi('https://love.example', send)
    await expect(api.status('s1', true)).rejects.toMatchObject({ status: 403, code: 'removed' })
    expect(send).toHaveBeenCalledWith(
      'https://love.example/guest/status',
      expect.objectContaining({ method: 'POST', credentials: 'omit', body: '{"session":"s1","wait":true}' })
    )
  })

  it('reports a refusal without a readable answer', async () => {
    const api = createGuestApi('https://love.example', async () => new Response('<html>', { status: 502 }))
    await expect(api.open('invite')).rejects.toMatchObject({ status: 502, code: undefined })
  })

  it('does not send requests when the address of the service is not set', async () => {
    const send = jest.fn()
    await expect(createGuestApi('', send).open('invite')).rejects.not.toBeInstanceOf(GuestApiError)
    expect(send).not.toHaveBeenCalled()
  })
})
