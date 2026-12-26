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

import { concatLink } from '@hcengineering/core'

export const VERSION_SYNC_INTERVAL_MS = 15_000
const VERSION_REQUEST_TIMEOUT_MS = 10_000

/** @public */
export interface VersionSyncOptions {
  /** Transactor endpoint, ws(s):// or http(s):// */
  endpoint: string
  /** Front service URL, its config.json is used when the transactor does not report the version */
  frontUrl: string
  /** Version of the running application */
  frontVersion: string
  /** Asks the application to look for a new build */
  requestUpdateCheck: () => void
  /** Called once when the server version becomes equal to the application version */
  onMatch: () => void
}

async function loadVersion<T> (
  url: string,
  getVersion: (response: T) => string | undefined
): Promise<string | undefined> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(VERSION_REQUEST_TIMEOUT_MS) })
    if (!response.ok) return undefined
    const body: T = await response.json()
    return getVersion(body)
  } catch (err: any) {
    console.warn('Failed to load version', { url, err })
    return undefined
  }
}

async function loadServerVersion (endpoint: string): Promise<string | undefined> {
  return await loadVersion<{ serverVersion?: string }>(
    concatLink(endpoint.replace(/^ws/, 'http'), '/api/v1/version'),
    (it) => it.serverVersion
  )
}

async function loadFrontVersion (frontUrl: string): Promise<string | undefined> {
  return await loadVersion<{ VERSION?: string }>(concatLink(frontUrl, '/config.json'), (it) => it.VERSION)
}

/**
 * Waits, without reloading the page, until the application and the server have the same version:
 * either the application finds and installs an update, or the server gets upgraded.
 * The front service may be upgraded earlier or later than the transactor, so its version is only a fallback
 * and counts only when it changes while waiting: otherwise the page would be reloaded on every check.
 * @returns a function that stops waiting
 * @public
 */
export function startVersionSync (options: VersionSyncOptions): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let frontVersionDiffered = false

  const schedule = (): void => {
    timer = setTimeout(() => {
      void check()
    }, VERSION_SYNC_INTERVAL_MS)
  }

  const isServerMatching = async (): Promise<boolean> => {
    const serverVersion = await loadServerVersion(options.endpoint)
    if (serverVersion !== undefined) return serverVersion === options.frontVersion

    const deployedVersion = await loadFrontVersion(options.frontUrl)
    if (deployedVersion === undefined) return false
    if (deployedVersion === options.frontVersion) return frontVersionDiffered
    frontVersionDiffered = true
    return false
  }

  const check = async (): Promise<void> => {
    options.requestUpdateCheck()
    const matching = await isServerMatching()
    if (stopped) return
    if (matching) {
      stopped = true
      options.onMatch()
      return
    }
    schedule()
  }

  options.requestUpdateCheck()
  schedule()

  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
