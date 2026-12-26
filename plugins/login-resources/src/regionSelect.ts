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

import { initThemeStore } from '@hcengineering/theme'
import RegionSelect from './components/RegionSelect.svelte'
import type { LoginRegion } from './regions'

export interface RegionSelectOptions {
  target: HTMLElement
  regions: LoginRegion[]
  selectedId: string | undefined
  /** Resolves to true when the app is restarting and the dialog has to stay open. */
  select: (id: string, inviteLink?: string) => Promise<boolean>
}

/**
 * Shows the region selection screen and resolves when the app can continue without a restart
 */
export async function showRegionSelect ({ target, regions, selectedId, select }: RegionSelectOptions): Promise<void> {
  initThemeStore()
  await new Promise<void>((resolve) => {
    const component = new RegionSelect({
      target,
      props: {
        regions,
        selectedId: selectedId ?? regions[0]?.id,
        select: async (id: string, inviteLink?: string) => {
          if (await select(id, inviteLink)) {
            return
          }
          component.$destroy()
          resolve()
        }
      }
    })
  })
}
