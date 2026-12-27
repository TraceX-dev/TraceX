//
// Copyright © 2024 Hardcore Engineering Inc.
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

import Store from 'electron-store'
import { PackedConfig } from './config'
import {
  CUSTOM_REGION_ID,
  DEFAULT_PARTITION,
  findRegionByServer,
  getCustomPartition,
  getInvitePath,
  parseRegions,
  RegionConfig,
  sanitizeServerUrl
} from './regions'

const DEV_PARTITION = 'persist:huly_dev'

/** Server and session the app works with. Region is undefined when the build has no regions. */
export interface Connection {
  server: string
  partition: string
  region?: { id: string, title: string }
}

export class Settings {
  private static readonly SETTINGS_KEY_SERVER = 'server'
  private static readonly SETTINGS_KEY_REGION = 'region'
  private static readonly SETTINGS_KEY_REGION_PENDING = 'region-selection-pending'
  private static readonly SETTINGS_KEY_PENDING_INVITE = 'pending-invite'
  private static readonly SETTINGS_KEY_MINIMIZE_TO_TRAY = 'minimize-to-tray'
  private static readonly SETTINGS_KEY_AUTO_LAUNCH = 'auto-launch'
  private static readonly SETTINGS_KEY_WINDOW_BOUNDS = 'windowBounds'
  private static readonly SETTINGS_KEY_DARK_THEME = 'dark-theme'

  private readonly store: Store
  private readonly isDev: boolean
  private readonly packedConfig?: PackedConfig
  private readonly regions: RegionConfig[]

  constructor (store: Store, isDev: boolean, packedConfig?: PackedConfig) {
    this.store = store
    this.isDev = isDev
    this.packedConfig = packedConfig
    this.regions = isDev ? [] : parseRegions(packedConfig?.regions)
  }

  /**
   * Migrates the saved server to a region. Existing installations stay on their server,
   * new ones have to select a region. Must be called before the app creates any session.
   */
  initRegion (hasExistingSession: boolean): void {
    const defaultRegion = this.getDefaultRegion()
    if (defaultRegion === undefined) {
      return
    }

    const savedServer = this.readSavedServer()
    if (savedServer !== undefined) {
      const region = findRegionByServer(this.regions, savedServer)
      if (region !== undefined) {
        this.selectRegion(region.id)
      }
      return
    }

    if (this.readString(Settings.SETTINGS_KEY_REGION) !== undefined || this.isRegionSelectionRequired()) {
      return
    }

    if (this.regions.length === 1 || hasExistingSession || this.getWindowBounds() !== undefined) {
      this.selectRegion(defaultRegion.id)
    } else {
      (this.store as any).set(Settings.SETTINGS_KEY_REGION_PENDING, true)
    }
  }

  getRegions (): RegionConfig[] {
    return this.regions
  }

  isRegionSelectionRequired (): boolean {
    return (
      this.regions.length > 1 &&
      this.readSavedServer() === undefined &&
      (this.store as any).get(Settings.SETTINGS_KEY_REGION_PENDING) === true
    )
  }

  /**
   * Saves the region and the invite that has to be opened in it.
   * Returns false when the region is unknown.
   */
  selectRegion (id: string, inviteLink: string = ''): boolean {
    const region = this.regions.find((it) => it.id === id)
    if (region === undefined) {
      return false
    }
    (this.store as any).set(Settings.SETTINGS_KEY_REGION, id)
    ;(this.store as any).delete(Settings.SETTINGS_KEY_SERVER)
    ;(this.store as any).delete(Settings.SETTINGS_KEY_REGION_PENDING)

    const invitePath = getInvitePath(region, inviteLink)
    if (invitePath !== undefined) {
      (this.store as any).set(Settings.SETTINGS_KEY_PENDING_INVITE, invitePath)
    } else {
      (this.store as any).delete(Settings.SETTINGS_KEY_PENDING_INVITE)
    }
    return true
  }

  /** Returns the path of the pending invite once. */
  takePendingInvite (): string | undefined {
    const invitePath = this.readString(Settings.SETTINGS_KEY_PENDING_INVITE)
    if (invitePath !== undefined) {
      (this.store as any).delete(Settings.SETTINGS_KEY_PENDING_INVITE)
    }
    return invitePath
  }

  getConnection (): Connection {
    const server = this.readServerUrl()
    if (this.isDev) {
      return { server, partition: DEV_PARTITION }
    }
    if (this.regions.length === 0) {
      return { server, partition: DEFAULT_PARTITION }
    }
    const region = findRegionByServer(this.regions, server)
    if (region !== undefined) {
      return { server, partition: region.partition, region: { id: region.id, title: region.title } }
    }
    return {
      server,
      partition: getCustomPartition(server),
      region: { id: CUSTOM_REGION_ID, title: server.replace(/^https?:\/\//, '') }
    }
  }

  readServerUrl (): string {
    const url = this.extractUrl()
    // Motivation: fix existing Huly installations (saved on disk URLs).
    return sanitizeServerUrl(url)
  }

  isMinimizeToTrayEnabled (): boolean {
    return (this.store as any).get(Settings.SETTINGS_KEY_MINIMIZE_TO_TRAY) as boolean ?? false
  }

  isAutoLaunchEnabled (): boolean {
    return (this.store as any).get(Settings.SETTINGS_KEY_AUTO_LAUNCH) as boolean ?? false
  }

  setMinimizeToTrayEnabled (enabled: boolean): void {
    (this.store as any).set(Settings.SETTINGS_KEY_MINIMIZE_TO_TRAY, enabled)
  }

  setAutoLaunchEnabled (enabled: boolean): void {
    (this.store as any).set(Settings.SETTINGS_KEY_AUTO_LAUNCH, enabled)
  }

  setServerUrl (serverUrl: string): void {
    const region = findRegionByServer(this.regions, serverUrl)
    if (region !== undefined) {
      this.selectRegion(region.id)
      return
    }
    (this.store as any).delete(Settings.SETTINGS_KEY_PENDING_INVITE)
    const sanitizedUrl: string = sanitizeServerUrl(serverUrl)
    ;(this.store as any).set(Settings.SETTINGS_KEY_SERVER, sanitizedUrl)
  }

  getWindowBounds (): any {
    return (this.store as any).get(Settings.SETTINGS_KEY_WINDOW_BOUNDS)
  }

  setWindowBounds (bounds: any): void {
    (this.store as any).set(Settings.SETTINGS_KEY_WINDOW_BOUNDS, bounds)
  }

  isDarkTheme (): boolean | undefined {
    return (this.store as any).get(Settings.SETTINGS_KEY_DARK_THEME) as boolean | undefined
  }

  setDarkTheme (dark: boolean): void {
    (this.store as any).set(Settings.SETTINGS_KEY_DARK_THEME, dark)
  }

  private extractUrl (): string {
    if (this.isDev) {
      return process.env.FRONT_URL ?? 'http://tracex.local:8087'
    }
    return (
      this.readSavedServer() ??
      this.readRegionServer() ??
      this.packedConfig?.server ??
      process.env.FRONT_URL ??
      'https://app.tracex.co'
    )
  }

  private getDefaultRegion (): RegionConfig | undefined {
    return this.regions.find((it) => it.id === this.packedConfig?.defaultRegion) ?? this.regions[0]
  }

  private readRegionServer (): string | undefined {
    const id = this.readString(Settings.SETTINGS_KEY_REGION)
    const region = this.regions.find((it) => it.id === id) ?? this.getDefaultRegion()
    return region?.server
  }

  private readSavedServer (): string | undefined {
    return this.readString(Settings.SETTINGS_KEY_SERVER)
  }

  private readString (key: string): string | undefined {
    const value: unknown = (this.store as any).get(key)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
}
