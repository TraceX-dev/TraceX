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


import { dialog } from 'electron'
import { RegionController } from '../../main/regionController'
import { PackedConfig } from '../../main/config'
import { Settings } from '../../main/settings'

jest.mock('electron-store', () => jest.fn())
jest.mock('electron', () => ({ dialog: { showMessageBox: jest.fn() } }))

const packedConfig: PackedConfig = {
  regions: [
    { id: 'eu', title: 'Europe', server: 'https://app.tracex.co', partition: 'persist:huly' },
    { id: 'us', title: 'United States', server: 'https://app-us.tracex.co', partition: 'persist:tracex-us' }
  ],
  defaultRegion: 'eu'
}

describe('RegionController', () => {
  const restart = jest.fn()
  const showMessageBox = jest.spyOn(dialog, 'showMessageBox')

  function createController (initial: Record<string, any>): { controller: RegionController, settings: Settings } {
    const store = new Map<string, any>(Object.entries(initial))
    const settings = new Settings(store as any, false, packedConfig)
    settings.initRegion(false)
    return { settings, controller: new RegionController(settings, { getMainWindow: () => undefined, restart }) }
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('first selection of the default region continues without a restart', () => {
    const { controller } = createController({})
    expect(controller.getState().selectionRequired).toBe(true)

    expect(controller.select('eu')).toBe(false)

    expect(controller.getState().selectionRequired).toBe(false)
    expect(restart).not.toHaveBeenCalled()
  })

  test('selection of another region restarts the app', () => {
    const { controller, settings } = createController({})

    expect(controller.select('us')).toBe(true)

    expect(settings.readServerUrl()).toBe('https://app-us.tracex.co')
    expect(restart).toHaveBeenCalledTimes(1)
  })

  test('unknown region is not saved', () => {
    const { controller, settings } = createController({ region: 'eu' })

    expect(() => controller.select('https://evil.example.com')).toThrow()

    expect(settings.getConnection().region?.id).toBe('eu')
    expect(restart).not.toHaveBeenCalled()
  })

  test('dialog switches the region after the confirmation', async () => {
    const { controller, settings } = createController({ region: 'eu' })
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })

    await controller.showSwitchDialog()

    expect(settings.getConnection().region?.id).toBe('us')
    expect(restart).toHaveBeenCalledTimes(1)
  })

  test('cancelled dialog keeps the region', async () => {
    const { controller, settings } = createController({ region: 'eu' })
    showMessageBox.mockResolvedValue({ response: 1, checkboxChecked: false })

    await controller.showSwitchDialog()

    expect(settings.getConnection().region?.id).toBe('eu')
    expect(restart).not.toHaveBeenCalled()
  })
})
