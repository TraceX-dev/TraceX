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

import { BrowserWindow, dialog, MessageBoxOptions } from 'electron'
import { RegionInfo, RegionState } from '../ui/types'
import { RegionConfig } from './regions'
import { Settings } from './settings'

export interface RegionControllerDeps {
  getMainWindow: () => BrowserWindow | undefined
  restart: () => void
}

function toRegionInfo ({ id, title, server }: RegionConfig): RegionInfo {
  return { id, title, server }
}

export class RegionController {
  constructor (
    private readonly settings: Settings,
    private readonly deps: RegionControllerDeps
  ) {}

  getState (): RegionState {
    return {
      regions: this.settings.getRegions().map(toRegionInfo),
      current: this.settings.getConnection().region,
      selectionRequired: this.settings.isRegionSelectionRequired()
    }
  }

  canSwitch (): boolean {
    return this.getOtherRegions().length > 0
  }

  /**
   * Saves the region and restarts the app when the server or the session has to change.
   * Returns true if the app is restarting.
   */
  select (id: string, inviteLink?: string): boolean {
    const before = this.settings.getConnection()
    if (!this.settings.selectRegion(id, inviteLink)) {
      throw new Error(`Unknown region: ${id}`)
    }
    const after = this.settings.getConnection()
    if (before.server === after.server && before.partition === after.partition) {
      return false
    }
    this.deps.restart()
    return true
  }

  async showSwitchDialog (): Promise<void> {
    if (this.settings.isRegionSelectionRequired()) {
      return
    }
    const regions = this.getOtherRegions()
    if (regions.length === 0) {
      return
    }

    const buttons = [...regions.map((it) => `Switch to ${it.title}`), 'Cancel']
    const cancelId = buttons.length - 1
    const options: MessageBoxOptions = {
      type: 'question',
      message: `Current region: ${this.settings.getConnection().region?.title ?? ''}`,
      detail:
        'The app will restart. Active calls and downloads will be interrupted. ' +
        'You will stay signed in to the current region.',
      buttons,
      defaultId: cancelId,
      cancelId,
      noLink: true
    }
    const window = this.deps.getMainWindow()
    const { response } = window !== undefined
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options)

    const region = regions[response]
    if (region !== undefined) {
      this.select(region.id)
    }
  }

  private getOtherRegions (): RegionConfig[] {
    const currentId = this.settings.getConnection().region?.id
    return this.settings.getRegions().filter((it) => it.id !== currentId)
  }
}
