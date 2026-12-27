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

export const CUSTOM_REGION_ID = 'custom'
export const DEFAULT_PARTITION = 'persist:huly'

const INVITE_PATH = '/login/join'
const CUSTOM_PARTITION_PREFIX = 'persist:tracex-custom'

/** Region entry of the packed config. */
export interface RegionConfig {
  id: string
  title: string
  server: string
  /** Electron session partition. Must stay stable between releases, otherwise users are signed out. */
  partition: string
}

/** Removes trailing slashes from the server URL. */
export function sanitizeServerUrl (serverUrl: string): string {
  let cleanUrl: string = serverUrl
  while (cleanUrl.endsWith('/')) {
    cleanUrl = cleanUrl.slice(0, -1)
  }
  return cleanUrl
}

function getServerKey (serverUrl: string): string {
  try {
    return sanitizeServerUrl(new URL(serverUrl).href)
  } catch {
    return sanitizeServerUrl(serverUrl)
  }
}

function isHttpsUrl (value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function isValidRegion (value: unknown): value is RegionConfig {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { id, title, server, partition }: Partial<Record<keyof RegionConfig, unknown>> = value
  return (
    typeof id === 'string' && id !== '' && id !== CUSTOM_REGION_ID &&
    typeof title === 'string' && title !== '' &&
    typeof server === 'string' && isHttpsUrl(server) &&
    typeof partition === 'string' && partition.startsWith('persist:')
  )
}

/** Returns valid regions with sanitized server URLs. Invalid and duplicated entries are skipped. */
export function parseRegions (regions: unknown): RegionConfig[] {
  if (!Array.isArray(regions)) {
    return []
  }
  const result: RegionConfig[] = []
  for (const region of regions as unknown[]) {
    if (!isValidRegion(region) || result.some((it) => it.id === region.id || it.partition === region.partition)) {
      console.error('Invalid region in the packed config:', region)
      continue
    }
    result.push({ ...region, server: sanitizeServerUrl(region.server) })
  }
  return result
}

export function findRegionByServer (regions: RegionConfig[], serverUrl: string): RegionConfig | undefined {
  const key = getServerKey(serverUrl)
  return regions.find((it) => getServerKey(it.server) === key)
}

/**
 * Returns the path and the query of an invite link to the region, so it can be opened after a restart.
 * Links to other servers and pages are ignored.
 */
export function getInvitePath (region: RegionConfig, link: string): string | undefined {
  const value = link.trim()
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`)
    const isInvite = url.pathname === INVITE_PATH && url.searchParams.has('inviteId')
    return isInvite && url.origin === new URL(region.server).origin ? `${url.pathname}${url.search}` : undefined
  } catch {
    return undefined
  }
}

/** Every custom server gets its own session, so tokens are never shared between servers. */
export function getCustomPartition (serverUrl: string): string {
  const hash = createHash('sha256').update(getServerKey(serverUrl)).digest('hex').slice(0, 12)
  return `${CUSTOM_PARTITION_PREFIX}-${hash}`
}
