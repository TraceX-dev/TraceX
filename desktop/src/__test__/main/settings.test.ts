//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { Settings } from '../../main/settings'
import { PackedConfig } from '../../main/config'

const createMockStore = (initial: Record<string, any> = {}): { get: jest.Mock, set: jest.Mock, delete: jest.Mock } => {
  const store = new Map<string, any>(Object.entries(initial))
  return {
    get: jest.fn((key: string) => store.get(key)),
    set: jest.fn((key: string, value: any) => { store.set(key, value) }),
    delete: jest.fn((key: string) => { store.delete(key) })
  }
}

jest.mock('electron-store', () => {
  return jest.fn()
})

describe('Settings', () => {
  let originalEnvironment: NodeJS.ProcessEnv
  let stubStoreInstance: ReturnType<typeof createMockStore>

  beforeEach(() => {
    originalEnvironment = process.env
    process.env = { ...originalEnvironment }
    stubStoreInstance = createMockStore()
    jest.clearAllMocks()
  })

  afterEach(() => {
    process.env = originalEnvironment
    jest.clearAllMocks()
  })

  describe('readServerUrl', () => {
    test('isDev is true', () => {
      const systemUnderTest = new Settings(stubStoreInstance as any, true)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe('http://tracex.local:8087')
    })

    test('isDev is true and FRONT_URL is set', () => {
      process.env.FRONT_URL = 'http://custom-dev.local:3000'
      const systemUnderTest = new Settings(stubStoreInstance as any, true)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe('http://custom-dev.local:3000')
    })

    test('isDev is false and server is in store', () => {
      const expectedUrl = 'https://stored.server.com'
      stubStoreInstance.get.mockReturnValue(expectedUrl)
      const systemUnderTest = new Settings(stubStoreInstance as any, false)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe(expectedUrl)
    })

    test('store is empty and packed config exists', () => {
      stubStoreInstance.get.mockReturnValue(undefined)
      const expectedUrl = 'https://packed.server.com'
      const packedConfig: PackedConfig = { server: expectedUrl }
      const systemUnderTest = new Settings(stubStoreInstance as any, false, packedConfig)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe(expectedUrl)
    })

    test('store and packed config are empty', () => {
      stubStoreInstance.get.mockReturnValue(undefined)
      const expectedUrl = 'https://env.server.com'
      process.env.FRONT_URL = expectedUrl
      const systemUnderTest = new Settings(stubStoreInstance as any, false)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe(expectedUrl)
    })

    test('all options are unavailable', () => {
      stubStoreInstance.get.mockReturnValue(undefined)
      delete process.env.FRONT_URL
      const systemUnderTest = new Settings(stubStoreInstance as any, false)

      const result = systemUnderTest.readServerUrl()

      expect(result).toBe('https://app.tracex.co')
    })

    test('all (store, packed config, environment) options are available', () => {
      const expectedUrl = 'https://store.priority.com'
      stubStoreInstance.get.mockReturnValue(expectedUrl)
      process.env.FRONT_URL = 'https://env.server.com'
      const packedConfig: PackedConfig = { server: 'https://packed.server.com' }
      const systemUnderTest = new Settings(stubStoreInstance as any, false, packedConfig)

      const actualUrl = systemUnderTest.readServerUrl()

      expect(actualUrl).toBe(expectedUrl)
    })
  })

  describe('read/write', () => {
    let systemUnderTest: Settings
    beforeEach(() => {
      systemUnderTest = new Settings(stubStoreInstance as any, false)
    })

    describe('isMinimizeToTrayEnabled', () => {
      test.each([
        { storedValue: true, expected: true, description: 'stored value is true' },
        { storedValue: false, expected: false, description: 'stored value is false' }
      ])('$description', ({ storedValue, expected }) => {
        stubStoreInstance.get.mockReturnValue(storedValue)

        const actualValue = systemUnderTest.isMinimizeToTrayEnabled()

        expect(actualValue).toBe(expected)
      })

      test.each([
        { storedValue: undefined, description: 'no value is stored (undefined)' },
        { storedValue: null, description: 'stored value is null' }
      ])('$description', ({ storedValue }) => {
        stubStoreInstance.get.mockReturnValue(storedValue)

        const actualValue = systemUnderTest.isMinimizeToTrayEnabled()

        expect(actualValue).toBe(false)
      })
    })

    describe('setMinimizeToTrayEnabled', () => {
      test.each([
        { value: true, description: 'stored value is true' },
        { value: false, description: 'stored value is false' }
      ])('$description', ({ value }) => {
        systemUnderTest.setMinimizeToTrayEnabled(value)

        expect(systemUnderTest.isMinimizeToTrayEnabled()).toBe(value)
        expect(systemUnderTest.isAutoLaunchEnabled()).toBe(false)
      })
    })

    describe('setAutoLaunchEnabled', () => {
      test.each([
        { value: true, description: 'stored value is true' },
        { value: false, description: 'stored value is false' }
      ])('$description', ({ value }) => {
        systemUnderTest.setAutoLaunchEnabled(value)

        expect(systemUnderTest.isAutoLaunchEnabled()).toBe(value)
        expect(systemUnderTest.isMinimizeToTrayEnabled()).toBe(false)
      })
    })

    describe('setServerUrl', () => {
      const expectedUrl = 'https://new.server.com'
      test.each([
        { serverUrl: 'https://new.server.com' },
        { serverUrl: 'https://new.server.com/' },
        { serverUrl: 'https://new.server.com//' }
      ])('write $serverUrl than read', ({ serverUrl }) => {
        systemUnderTest.setServerUrl(serverUrl)

        expect(systemUnderTest.readServerUrl()).toBe(expectedUrl)
      })
    })

    describe('getWindowBounds', () => {
      test('read', () => {
        const expectedValue = { x: 100, y: 300, width: 500, height: 700 }
        stubStoreInstance.get.mockReturnValue(expectedValue)

        const actulValue = systemUnderTest.getWindowBounds()

        expect(actulValue).toEqual(expectedValue)
      })

      test('no bounds are stored', () => {
        stubStoreInstance.get.mockReturnValue(undefined)

        expect(systemUnderTest.getWindowBounds()).toBeUndefined()
      })
    })

    describe('setWindowBounds', () => {
      test('write than read', () => {
        const expectedValue = { x: 100, y: 200, width: 800, height: 600 }

        systemUnderTest.setWindowBounds(expectedValue)

        expect(systemUnderTest.getWindowBounds()).toBe(expectedValue)
      })
    })
  })

  describe('regions', () => {
    const packedConfig: PackedConfig = {
      server: 'https://app.tracex.co/',
      regions: [
        { id: 'eu', title: 'Europe', server: 'https://app.tracex.co', partition: 'persist:huly' },
        { id: 'us', title: 'United States', server: 'https://app-us.tracex.co', partition: 'persist:tracex-us' }
      ],
      defaultRegion: 'eu'
    }

    function createSettings (initial: Record<string, any>, hasExistingSession: boolean = false): Settings {
      stubStoreInstance = createMockStore(initial)
      const settings = new Settings(stubStoreInstance as any, false, packedConfig)
      settings.initRegion(hasExistingSession)
      return settings
    }

    test('new installation has to select a region', () => {
      const settings = createSettings({})

      expect(settings.isRegionSelectionRequired()).toBe(true)
      expect(settings.getConnection().region?.id).toBe('eu')
    })

    test('selection is still required after closing the app without a choice', () => {
      const settings = createSettings({})
      settings.setWindowBounds({ width: 100, height: 100 })

      settings.initRegion(true)

      expect(settings.isRegionSelectionRequired()).toBe(true)
    })

    test.each([
      { name: 'existing session', initial: {}, hasSession: true },
      { name: 'saved window bounds', initial: { windowBounds: { width: 100 } }, hasSession: false },
      { name: 'saved server', initial: { server: 'https://app.tracex.co' }, hasSession: false }
    ])('existing installation stays in the default region: $name', ({ initial, hasSession }) => {
      const settings = createSettings(initial, hasSession)

      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(settings.getConnection()).toEqual({
        server: 'https://app.tracex.co',
        partition: 'persist:huly',
        region: { id: 'eu', title: 'Europe' }
      })
    })

    test('saved server is migrated to the matching region', () => {
      const settings = createSettings({ server: 'https://app-us.tracex.co/' })

      expect(settings.getConnection().region?.id).toBe('us')
      expect(settings.getConnection().partition).toBe('persist:tracex-us')
      expect(stubStoreInstance.get('server')).toBeUndefined()
    })

    test('unknown saved server is kept as a custom region with its own session', () => {
      const settings = createSettings({ server: 'https://custom.example.com' }, true)

      const connection = settings.getConnection()
      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(connection.server).toBe('https://custom.example.com')
      expect(connection.region).toEqual({ id: 'custom', title: 'custom.example.com' })

      settings.setServerUrl('https://other.example.com')
      expect(settings.getConnection().partition).not.toBe(connection.partition)
    })

    test('selecting a region replaces the custom server', () => {
      const settings = createSettings({ server: 'https://custom.example.com' })

      expect(settings.selectRegion('us')).toBe(true)

      expect(settings.readServerUrl()).toBe('https://app-us.tracex.co')
    })

    test('server option selects the matching region', () => {
      const settings = createSettings({})

      settings.setServerUrl('https://app-us.tracex.co/')

      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(settings.getConnection().region?.id).toBe('us')
    })

    test('unknown region is rejected', () => {
      const settings = createSettings({ region: 'eu' })

      expect(settings.selectRegion('unknown')).toBe(false)
      expect(settings.getConnection().region?.id).toBe('eu')
    })

    test('region removed from the build falls back to the default one', () => {
      const settings = createSettings({ region: 'removed' })

      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(settings.getConnection().region?.id).toBe('eu')
    })

    test('build with one region never asks for it, even after another region is added', () => {
      const settings = new Settings(stubStoreInstance as any, false, {
        ...packedConfig,
        regions: packedConfig.regions?.slice(0, 1)
      })
      settings.initRegion(false)
      const updated = new Settings(stubStoreInstance as any, false, packedConfig)
      updated.initRegion(false)

      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(updated.isRegionSelectionRequired()).toBe(false)
      expect(updated.getConnection().region?.id).toBe('eu')
    })

    test('invite is returned once after the region selection', () => {
      const settings = createSettings({})

      settings.selectRegion('us', 'https://app-us.tracex.co/login/join?inviteId=1')

      expect(settings.takePendingInvite()).toBe('/login/join?inviteId=1')
      expect(settings.takePendingInvite()).toBeUndefined()
    })

    test('invite is dropped when the server changes', () => {
      const settings = createSettings({})
      const link = 'https://app-us.tracex.co/login/join?inviteId=1'

      settings.selectRegion('us', link)
      settings.selectRegion('eu')
      expect(settings.takePendingInvite()).toBeUndefined()

      settings.selectRegion('us', link)
      settings.setServerUrl('https://custom.example.com')
      expect(settings.takePendingInvite()).toBeUndefined()
    })

    test('build without regions keeps the old behavior', () => {
      const settings = new Settings(stubStoreInstance as any, false, { server: 'https://packed.server.com' })
      settings.initRegion(false)

      expect(settings.isRegionSelectionRequired()).toBe(false)
      expect(settings.getConnection()).toEqual({ server: 'https://packed.server.com', partition: 'persist:huly' })
    })

    test('dev mode ignores regions', () => {
      const settings = new Settings(stubStoreInstance as any, true, packedConfig)
      settings.initRegion(false)

      expect(settings.getRegions()).toEqual([])
      expect(settings.getConnection().partition).toBe('persist:huly_dev')
    })
  })
})
