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

export interface LoginRegion {
  id: string
  title: string
  server: string
}

function getHost (link: string): string | undefined {
  const value = link.trim()
  if (value === '') {
    return undefined
  }
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).host
  } catch {
    return undefined
  }
}

/**
 * Finds a region by any link to its server, e.g. by an invite link
 */
export function findRegionByLink (link: string, regions: LoginRegion[]): LoginRegion | undefined {
  const host = getHost(link)
  return host !== undefined ? regions.find((it) => getHost(it.server) === host) : undefined
}
