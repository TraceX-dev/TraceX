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

// A remounted <img> paints blank or a placeholder until its bytes are read again, even on an HTTP
// cache hit. Holding on to loaded logos lets the browser reuse them at once.

interface LoadedAvatar {
  src: string
  // Only held so the browser keeps the decoded image in memory.
  image: HTMLImageElement
  loadedAt: number
}

const REFRESH_INTERVAL = 5 * 60 * 1000
const MAX_LOADED = 500

const loadedAvatars = new Map<string, LoadedAvatar>()
const refreshingUrls = new Set<string>()
// Logos confirmed missing (404), so reopening the switcher doesn't refetch them until reload.
const missingUrls = new Set<string>()

export function isAvatarMissing (url: string): boolean {
  return missingUrls.has(url)
}

export function isAvatarLoaded (url: string, src: string): boolean {
  return loadedAvatars.get(url)?.src === src
}

/**
 * Returns the src to render for a logo URL. An old in-memory logo is still returned right away,
 * while a fresh copy is loaded in the background for the next time it is shown.
 */
export function getAvatarSrc (url: string): string {
  const loaded = loadedAvatars.get(url)
  if (loaded === undefined) return url
  // URLs built by withBlobVersion change together with the logo, so they never get stale.
  const isVersioned = /[?&]v=/.test(url)
  if (!isVersioned && Date.now() - loaded.loadedAt > REFRESH_INTERVAL) {
    refreshAvatar(url)
  }
  return loaded.src
}

export function rememberLoadedAvatar (url: string, src: string): void {
  if (loadedAvatars.has(url)) return
  const image = new Image()
  image.src = src
  storeAvatar(url, src, image)
}

/**
 * <img> errors carry no status, so ask the server whether the logo is really missing
 * rather than remembering transient failures for the whole session.
 */
export async function rememberIfAvatarMissing (url: string, src: string): Promise<void> {
  try {
    const res = await fetch(src, { method: 'HEAD' })
    if (res.status === 404) {
      missingUrls.add(url)
      loadedAvatars.delete(url)
    }
  } catch {
    // Network error: transient, don't remember.
  }
}

function storeAvatar (url: string, src: string, image: HTMLImageElement): void {
  loadedAvatars.set(url, { src, image, loadedAt: Date.now() })
  if (loadedAvatars.size > MAX_LOADED) {
    const oldest = loadedAvatars.keys().next().value
    if (oldest !== undefined) loadedAvatars.delete(oldest)
  }
}

function refreshAvatar (url: string): void {
  if (refreshingUrls.has(url)) return
  refreshingUrls.add(url)

  // The browser reuses an in-memory image for the same URL, so a refresh needs a distinct one.
  const src = `${url}${url.includes('?') ? '&' : '?'}r=${Date.now()}`
  const image = new Image()
  image.onload = () => {
    refreshingUrls.delete(url)
    storeAvatar(url, src, image)
  }
  image.onerror = () => {
    refreshingUrls.delete(url)
    void rememberIfAvatarMissing(url, src)
  }
  image.src = src
}
