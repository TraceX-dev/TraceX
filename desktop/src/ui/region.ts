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

import { IPCMainExposed } from './types'

const LANGUAGE_KEY = 'lang'

/**
 * Asks for a region on the first launch.
 * Must finish before the server config is loaded: the server depends on the region.
 */
export async function configureRegion (ipcMain: IPCMainExposed): Promise<void> {
  const { regions, current, selectionRequired } = await ipcMain.getRegionState()
  if (!selectionRequired) {
    return
  }

  const { showRegionSelect } = await import('@hcengineering/login-resources')
  const savedLanguage = localStorage.getItem(LANGUAGE_KEY)
  await showRegionSelect({
    target: document.body,
    regions,
    selectedId: current?.id,
    select: ipcMain.selectRegion
  })
  if (savedLanguage === null) {
    localStorage.removeItem(LANGUAGE_KEY)
  }
}
