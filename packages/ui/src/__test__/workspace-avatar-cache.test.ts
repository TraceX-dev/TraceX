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

import {
  getAvatarSrc,
  isAvatarLoaded,
  isAvatarMissing,
  rememberIfAvatarMissing,
  rememberLoadedAvatar
} from '../workspace-avatar-cache'

class FakeImage {
  static created: FakeImage[] = []
  src = ''
  onload: () => void = () => {}
  onerror: () => void = () => {}

  constructor () {
    FakeImage.created.push(this)
  }
}

const originalImage = globalThis.Image
const originalFetch = globalThis.fetch
const STALE = 6 * 60 * 1000

function mockStatus (status: number): void {
  const response: Partial<Response> = { status }
  globalThis.fetch = jest.fn().mockResolvedValue(response)
}

async function flushPromises (): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('workspace avatar cache', () => {
  let now = 1000

  beforeEach(() => {
    FakeImage.created = []
    globalThis.Image = FakeImage as unknown as typeof Image
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    globalThis.Image = originalImage
    globalThis.fetch = originalFetch
  })

  it('reuses a loaded logo without refreshing it while fresh', () => {
    const url = 'http://preview/fresh/logo'
    expect(getAvatarSrc(url)).toBe(url)
    expect(isAvatarLoaded(url, url)).toBe(false)

    rememberLoadedAvatar(url, url)
    expect(isAvatarLoaded(url, getAvatarSrc(url))).toBe(true)
    expect(FakeImage.created).toHaveLength(1)
  })

  it('serves the old logo until the background refresh is loaded', () => {
    const url = 'http://preview/stale/logo'
    rememberLoadedAvatar(url, url)
    now += STALE

    expect(getAvatarSrc(url)).toBe(url)
    expect(getAvatarSrc(url)).toBe(url)
    expect(FakeImage.created).toHaveLength(2)

    const refreshed = FakeImage.created[1]
    refreshed.onload()
    expect(refreshed.src).not.toBe(url)
    expect(getAvatarSrc(url)).toBe(refreshed.src)
    expect(isAvatarLoaded(url, refreshed.src)).toBe(true)
  })

  it('does not refresh versioned URLs', () => {
    const url = 'http://preview/versioned/logo?v=1'
    rememberLoadedAvatar(url, url)
    now += STALE

    expect(getAvatarSrc(url)).toBe(url)
    expect(FakeImage.created).toHaveLength(1)
  })

  it('keeps the old logo on a transient refresh failure and drops it on 404', async () => {
    const url = 'http://preview/removed/logo'
    rememberLoadedAvatar(url, url)
    now += STALE

    mockStatus(500)
    getAvatarSrc(url)
    FakeImage.created[1].onerror()
    await flushPromises()
    expect(isAvatarMissing(url)).toBe(false)
    expect(isAvatarLoaded(url, url)).toBe(true)

    mockStatus(404)
    getAvatarSrc(url)
    FakeImage.created[2].onerror()
    await flushPromises()
    expect(isAvatarMissing(url)).toBe(true)
    expect(isAvatarLoaded(url, url)).toBe(false)
  })

  it('does not remember network errors as missing', async () => {
    const url = 'http://preview/offline/logo'
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline'))
    await rememberIfAvatarMissing(url, url)
    expect(isAvatarMissing(url)).toBe(false)
  })
})
