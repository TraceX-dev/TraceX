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

import type { Timestamp } from '@hcengineering/core'

import { GuestApiError, type GuestApi, type GuestMeetingInfo } from './guest-api'

/** Version of the recording consent text this page shows; the love service accepts only the current one. */
export const GUEST_CONSENT_VERSION = '1'

export const GUEST_NAME_MAX_LENGTH = 64

/** How often the page asks whether a scheduled meeting has started. */
export const MEETING_CHECK_MS = 15 * 1000

/** A guest who was refused can ask again after this time. */
export const ASK_AGAIN_MS = 60 * 1000

const RETRY_MS = 3 * 1000

const STATUS_PAUSE_MS = 1000

const CONNECT_ATTEMPTS = 3

const STORAGE_KEY = 'love.guest'

export type GuestStep =
  | 'loading'
  | 'unavailable'
  | 'invalid'
  | 'form'
  | 'scheduled'
  | 'waiting'
  | 'connecting'
  | 'meeting'
  | 'left'
  | 'denied'
  | 'removed'
  | 'finished'
  | 'elsewhere'

/** Why the previous action of a guest did not work; shown next to the button that repeats it. */
export type GuestProblem =
  | 'invalid-name'
  | 'lobby-full'
  | 'meeting-full'
  | 'no-answer'
  | 'disconnected'
  | 'outdated-page'
  | 'too-many-requests'
  | 'failed'

export type DisconnectCause = 'replaced' | 'closed' | 'lost'

export interface GuestMedia {
  camera: boolean
  microphone: boolean
}

export interface GuestView {
  step: GuestStep
  name: string
  media: GuestMedia
  meeting?: GuestMeetingInfo
  /** How far the clock of the service is ahead of the clock of this browser. */
  clockShift: number
  busy: boolean
  problem?: GuestProblem
  askAgainOn?: Timestamp
}

/** What survives a reload of the page. */
interface SavedGuest {
  invite: string
  name: string
  media: GuestMedia
  session?: string
  entered?: boolean
  left?: boolean
  askAgainOn?: Timestamp
}

export interface GuestFlowDeps {
  api: GuestApi
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  connect: (wsUrl: string, token: string, media: GuestMedia) => Promise<void>
  disconnect: () => Promise<void>
  onChange: (view: GuestView) => void
  now?: () => Timestamp
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

/** The invite token in the fragment of a guest link: `#i=<token>`. */
export function parseInviteFragment (hash: string): string | undefined {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('i')
  return token === null || token === '' ? undefined : token
}

function isGuestMedia (value: any): value is GuestMedia {
  return typeof value?.camera === 'boolean' && typeof value?.microphone === 'boolean'
}

function parseSavedGuest (value: string | null): SavedGuest | undefined {
  if (value === null) return undefined
  try {
    const saved = JSON.parse(value)
    if (typeof saved?.invite !== 'string' || typeof saved.name !== 'string' || !isGuestMedia(saved.media)) {
      return undefined
    }
    return saved
  } catch {
    return undefined
  }
}

async function sleepFor (ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

/**
 * Leads a guest from a link to the meeting and back out of it.
 * Only one activity runs at a time: starting the next one aborts the previous, whose late answers are ignored.
 */
export class GuestFlow {
  private current: GuestView = {
    step: 'loading',
    name: '',
    media: { camera: true, microphone: true },
    clockShift: 0,
    busy: false
  }

  private saved: SavedGuest | undefined
  private activity = new AbortController()
  private readonly now: () => Timestamp
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>

  constructor (private readonly deps: GuestFlowDeps) {
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? sleepFor
  }

  get view (): GuestView {
    return this.current
  }

  /** Begin with the invite of a link, or continue what this tab was doing when there is none. */
  async start (invite: string | undefined): Promise<void> {
    const signal = this.begin()
    const saved = this.load()
    if (invite === undefined && saved === undefined) {
      this.show('invalid')
      return
    }

    if (saved !== undefined && (invite === undefined || saved.invite === invite)) {
      this.saved = saved
    } else if (invite !== undefined) {
      this.saved = { invite, name: saved?.name ?? '', media: saved?.media ?? this.current.media }
      this.save()
    }
    this.show('loading', { name: this.saved?.name, media: this.saved?.media })

    if (this.saved?.session !== undefined) await this.resume(signal)
    else await this.open(signal)
  }

  /** Follow a link that was put into the address of the open page. */
  async openLink (invite: string): Promise<void> {
    const inMeeting = this.current.step === 'meeting' || this.current.step === 'connecting'
    if (inMeeting && this.saved?.invite === invite) return
    const signal = this.begin()
    if (inMeeting) {
      this.show('loading')
      await this.deps.disconnect()
      if (signal.aborted) return
    }
    await this.start(invite)
  }

  stop (): void {
    this.activity.abort()
  }

  setMedia (media: GuestMedia): void {
    if (this.saved !== undefined) {
      this.saved.media = media
      this.save()
    }
    this.update({ media })
  }

  /** Ask to join; before the meeting starts the request is kept and sent when it does. */
  async ask (name: string): Promise<void> {
    if (this.saved === undefined || this.current.busy) return
    this.saved.name = name.trim()
    this.save()
    this.update({ name: this.saved.name, problem: undefined })
    const signal = this.begin()
    if (this.current.meeting?.meetingStatus === 'scheduled') {
      this.show('scheduled')
      await this.watchMeeting(signal)
    } else {
      await this.request(signal)
    }
  }

  async cancel (): Promise<void> {
    const signal = this.begin()
    const session = this.saved?.session
    if (this.current.step === 'waiting' && session !== undefined) {
      this.forgetSession()
      await this.deps.api.cancel(session).catch(() => {})
      if (signal.aborted) return
    }
    await this.open(signal)
  }

  /** Return to the form after a refusal. */
  async askAgain (): Promise<void> {
    await this.open(this.begin())
  }

  /** Repeat at once what failed because the service did not answer. */
  async retry (): Promise<void> {
    const signal = this.begin()
    this.show('loading')
    await this.enter(signal)
  }

  async leave (): Promise<void> {
    this.begin()
    if (this.saved !== undefined) {
      this.saved.left = true
      this.save()
    }
    this.show('left')
    await this.deps.disconnect()
  }

  /** Come back by the admission the guest already has. */
  async rejoin (): Promise<void> {
    const signal = this.begin()
    this.show('connecting')
    await this.enter(signal)
  }

  /**
   * The connection to the room is closed. The media client also closes it when the page is reloaded or put to sleep,
   * so only `leave` is remembered as a wish to stay out.
   */
  async disconnected (cause: DisconnectCause): Promise<void> {
    if (this.current.step !== 'meeting') return
    if (cause !== 'lost') {
      this.begin()
      this.show(cause === 'replaced' ? 'elsewhere' : 'left')
      return
    }
    const signal = this.begin()
    this.show('connecting')
    await this.sleep(STATUS_PAUSE_MS, signal)
    if (!signal.aborted) await this.enter(signal)
  }

  private async open (signal: AbortSignal, problem?: GuestProblem): Promise<void> {
    this.show('loading')
    const meeting = await this.loadMeeting(signal, problem === 'no-answer')
    if (meeting === undefined) return
    this.show('form', { problem })
    if (meeting.meetingStatus === 'scheduled') await this.watchMeeting(signal)
    else if (problem === 'disconnected') await this.watchEnd(signal)
  }

  /** Read the meeting, repeating while the service does not answer; undefined when there is nothing to continue with. */
  private async loadMeeting (signal: AbortSignal, wasActive = false): Promise<GuestMeetingInfo | undefined> {
    const invite = this.saved?.invite
    if (invite === undefined) return undefined
    while (!signal.aborted) {
      try {
        const meeting = await this.deps.api.open(invite)
        if (signal.aborted) return undefined
        this.update({ meeting, clockShift: meeting.now - this.now() })
        return meeting
      } catch (err) {
        if (signal.aborted) return undefined
        if (err instanceof GuestApiError && err.status === 404) {
          this.show(wasActive || this.saved?.entered === true ? 'finished' : 'invalid')
          return undefined
        }
        if (this.current.step === 'loading') this.show('unavailable')
        await this.sleep(MEETING_CHECK_MS, signal)
      }
    }
    return undefined
  }

  /**
   * Wait for a scheduled meeting to start. A request that is sent without the guest at the screen
   * turns their camera and microphone off.
   */
  private async watchMeeting (signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.sleep(MEETING_CHECK_MS, signal)
      if (signal.aborted) return
      const meeting = await this.loadMeeting(signal)
      if (meeting === undefined) return
      if (meeting.meetingStatus !== 'active') continue
      if (this.current.step === 'scheduled') {
        this.setMedia({ camera: false, microphone: false })
        await this.request(signal)
      }
      return
    }
  }

  /** A meeting that everybody has left ends a little later than its guests are disconnected. */
  private async watchEnd (signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.sleep(MEETING_CHECK_MS, signal)
      if (signal.aborted || (await this.loadMeeting(signal)) === undefined) return
    }
  }

  private async request (signal: AbortSignal): Promise<void> {
    const saved = this.saved
    if (saved === undefined) return
    this.update({ busy: true })
    try {
      const { session } = await this.deps.api.request({
        invite: saved.invite,
        name: saved.name,
        consentVersion: GUEST_CONSENT_VERSION,
        session: saved.session
      })
      if (signal.aborted) return
      saved.session = session
      saved.entered = false
      saved.left = false
      saved.askAgainOn = undefined
      this.save()
      this.show('waiting')
    } catch (err) {
      if (!signal.aborted) await this.requestRefused(err, signal)
      return
    }
    await this.awaitDecision(signal)
  }

  private async requestRefused (err: unknown, signal: AbortSignal): Promise<void> {
    const status = err instanceof GuestApiError ? err.status : undefined
    const code = err instanceof GuestApiError ? err.code : undefined
    if (code === 'not-started') {
      this.show('scheduled')
      await this.watchMeeting(signal)
    } else if (code === 'invalid-invite') {
      this.show(this.saved?.entered === true ? 'finished' : 'invalid')
    } else if (code === 'removed') {
      this.show('removed')
    } else if (code === 'try-later') {
      this.showDenied()
    } else if (code === 'invalid-name' || code === 'lobby-full') {
      this.show('form', { problem: code })
    } else if (code === 'consent-required') {
      this.show('form', { problem: 'outdated-page' })
    } else {
      this.show('form', { problem: status === 429 ? 'too-many-requests' : 'failed' })
    }
  }

  private async awaitDecision (signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const session = this.saved?.session
      if (session === undefined) return
      try {
        const asked = this.now()
        const { status } = await this.deps.api.status(session, true, signal)
        if (signal.aborted) return
        if (status !== 'waiting') {
          await this.enter(signal)
          return
        }
        if (this.now() - asked < STATUS_PAUSE_MS) await this.sleep(STATUS_PAUSE_MS, signal)
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof GuestApiError && err.status === 401) {
          await this.sessionLost(signal)
          return
        }
        await this.sleep(RETRY_MS, signal)
      }
    }
  }

  private async resume (signal: AbortSignal): Promise<void> {
    if (this.saved?.left === true) this.show('left')
    else await this.enter(signal)
  }

  /** Act on the current state of the request: connect when it is granted, otherwise show what became of it. */
  private async enter (signal: AbortSignal): Promise<void> {
    let failures = 0
    while (!signal.aborted) {
      const session = this.saved?.session
      if (session === undefined) {
        await this.open(signal)
        return
      }
      let answered = false
      try {
        const state = await this.deps.api.status(session, false, signal)
        answered = true
        if (signal.aborted) return
        if (state.token === undefined || state.wsUrl === undefined) {
          await this.showDecision(state.status, signal)
          return
        }
        this.show('connecting')
        await this.deps.connect(state.wsUrl, state.token, this.current.media)
        if (signal.aborted) {
          if (this.current.step !== 'connecting' && this.current.step !== 'meeting') await this.deps.disconnect()
          return
        }
        this.entered()
        return
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof GuestApiError && err.status === 401) {
          await this.sessionLost(signal)
          return
        }
        if (err instanceof GuestApiError && err.code === 'meeting-full') {
          this.show('left', { problem: 'meeting-full' })
          return
        }
        if (!answered && this.saved?.entered !== true) {
          this.show('unavailable')
        } else if (++failures >= CONNECT_ATTEMPTS) {
          this.show('left', { problem: 'failed' })
          return
        }
        await this.sleep(RETRY_MS, signal)
      }
    }
  }

  private entered (): void {
    if (this.saved !== undefined) {
      this.saved.entered = true
      this.saved.left = false
      this.save()
    }
    this.show('meeting')
  }

  private async showDecision (status: string, signal: AbortSignal): Promise<void> {
    if (status === 'waiting') {
      this.show('waiting')
      await this.awaitDecision(signal)
    } else if (status === 'denied') {
      this.showDenied(this.saved?.askAgainOn)
    } else if (status === 'removed') {
      this.show('removed')
    } else if (status === 'expired' && this.saved?.entered === true) {
      if (this.current.step !== 'loading') await this.sleep(RETRY_MS, signal)
      if (!signal.aborted) await this.open(signal, 'disconnected')
    } else {
      await this.open(signal, status === 'expired' ? 'no-answer' : undefined)
    }
  }

  private showDenied (askAgainOn: Timestamp = this.now() + ASK_AGAIN_MS): void {
    if (this.saved !== undefined) {
      this.saved.askAgainOn = askAgainOn
      this.save()
    }
    this.show('denied', { askAgainOn })
  }

  private async sessionLost (signal: AbortSignal): Promise<void> {
    this.forgetSession()
    await this.open(signal)
  }

  private begin (): AbortSignal {
    this.activity.abort()
    this.activity = new AbortController()
    if (this.current.busy) this.update({ busy: false })
    return this.activity.signal
  }

  private show (step: GuestStep, extra: Partial<GuestView> = {}): void {
    this.update({ problem: undefined, askAgainOn: undefined, busy: false, ...extra, step })
  }

  private update (change: Partial<GuestView>): void {
    this.current = { ...this.current, ...change }
    this.deps.onChange(this.current)
  }

  private load (): SavedGuest | undefined {
    try {
      return parseSavedGuest(this.deps.storage.getItem(STORAGE_KEY))
    } catch {
      return undefined
    }
  }

  private save (): void {
    try {
      this.deps.storage.setItem(STORAGE_KEY, JSON.stringify(this.saved))
    } catch {
      console.warn('The guest page cannot use the session storage')
    }
  }

  private forgetSession (): void {
    if (this.saved === undefined) return
    this.saved.session = undefined
    this.saved.entered = undefined
    this.saved.left = undefined
    this.save()
  }
}
