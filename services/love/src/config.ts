//
// Copyright © 2024 Hardcore Engineering Inc.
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

interface Config {
  AccountsURL: string
  Port: number
  ServiceID: string

  LiveKitProject: string
  LiveKitHost: string
  ApiKey: string
  ApiSecret: string

  LiveKitWebhookKey: string
  LiveKitWebhookSecret: string

  StorageConfig: string
  S3StorageConfig: string
  // Datalake location for recordings, default one when not set
  StorageLocation: string
  Secret: string

  RecordingPreset: string

  // Server-wide switches, enabled unless set to 'false'
  RecordingEnabled: boolean
  TranscriptionEnabled: boolean

  BillingUrl: string
  BillingPollInterval: number
  UseGlobalLiveKit: boolean

  Agents: string[] // A comma-separated list of agent types to run

  WebHookUrl: string
  UseEgressWebHook: boolean

  // Polling configuration
  PollingIntervalMs: number

  // Origins allowed to call the service from a browser; any origin when empty
  CorsOrigins: string[]

  // Proxies in front of the service whose X-Forwarded-For is trusted, for the client address; none when empty
  TrustProxy: string[]

  // Limits of guests in one meeting: admitted at a time and waiting for a decision
  MaxGuests: number
  MaxWaitingGuests: number
}

const envMap: { [key in keyof Config]: string } = {
  AccountsURL: 'ACCOUNTS_URL',
  Port: 'PORT',

  LiveKitProject: 'LIVEKIT_PROJECT',
  LiveKitHost: 'LIVEKIT_HOST',
  ApiKey: 'LIVEKIT_API_KEY',
  ApiSecret: 'LIVEKIT_API_SECRET',
  LiveKitWebhookKey: 'LIVEKIT_WEBHOOK_API_KEY',
  LiveKitWebhookSecret: 'LIVEKIT_WEBHOOK_API_SECRET',

  StorageConfig: 'STORAGE_CONFIG',
  S3StorageConfig: 'S3_STORAGE_CONFIG',
  StorageLocation: 'STORAGE_LOCATION',
  Secret: 'SECRET',
  ServiceID: 'SERVICE_ID',

  RecordingPreset: 'RECORDING_PRESET',
  RecordingEnabled: 'RECORDING_ENABLED',
  TranscriptionEnabled: 'TRANSCRIPTION_ENABLED',

  BillingUrl: 'BILLING_URL',
  BillingPollInterval: 'BILLING_POLL_INTERVAL',
  UseGlobalLiveKit: 'USE_GLOBAL_LIVEKIT',
  Agents: 'AGENTS',
  WebHookUrl: 'WEBHOOK_URL',
  UseEgressWebHook: 'USE_EGRESS_WEBHOOK',

  PollingIntervalMs: 'POLLING_INTERVAL_MS',
  CorsOrigins: 'CORS_ORIGINS',
  TrustProxy: 'TRUST_PROXY',
  MaxGuests: 'MAX_MEETING_GUESTS',
  MaxWaitingGuests: 'MAX_WAITING_GUESTS'
}

const parseNumber = (str: string | undefined): number | undefined => (str !== undefined ? Number(str) : undefined)

const config: Config = (() => {
  const params: Partial<Config> = {
    AccountsURL: process.env[envMap.AccountsURL],
    Port: parseNumber(process.env[envMap.Port]) ?? 8096,
    LiveKitProject: process.env[envMap.LiveKitProject],
    LiveKitHost: process.env[envMap.LiveKitHost],
    ApiKey: process.env[envMap.ApiKey],
    ApiSecret: process.env[envMap.ApiSecret],
    LiveKitWebhookKey: process.env[envMap.LiveKitWebhookKey] ?? '',
    LiveKitWebhookSecret: process.env[envMap.LiveKitWebhookSecret] ?? '',
    StorageConfig: process.env[envMap.StorageConfig],
    S3StorageConfig: process.env[envMap.S3StorageConfig],
    StorageLocation: process.env[envMap.StorageLocation],
    Secret: process.env[envMap.Secret],
    ServiceID: process.env[envMap.ServiceID] ?? 'love-service',
    RecordingPreset: process.env[envMap.RecordingPreset] ?? '720p',
    RecordingEnabled: process.env[envMap.RecordingEnabled] !== 'false',
    TranscriptionEnabled: process.env[envMap.TranscriptionEnabled] !== 'false',
    BillingUrl: process.env[envMap.BillingUrl] ?? '',
    BillingPollInterval: parseNumber(process.env[envMap.BillingPollInterval]) ?? 15,
    UseGlobalLiveKit: process.env[envMap.UseGlobalLiveKit] === 'true',
    Agents: (process.env[envMap.Agents] ?? '').split(','),
    WebHookUrl: process.env[envMap.WebHookUrl] ?? '',
    UseEgressWebHook: process.env[envMap.UseEgressWebHook] === 'true',
    PollingIntervalMs: parseNumber(process.env[envMap.PollingIntervalMs]) ?? 30000, // Default: 30 seconds
    CorsOrigins: (process.env[envMap.CorsOrigins] ?? '')
      .split(',')
      .map((it) => it.trim())
      .filter((it) => it !== ''),
    TrustProxy: (process.env[envMap.TrustProxy] ?? '')
      .split(',')
      .map((it) => it.trim())
      .filter((it) => it !== ''),
    MaxGuests: parseNumber(process.env[envMap.MaxGuests]) ?? 50,
    MaxWaitingGuests: parseNumber(process.env[envMap.MaxWaitingGuests]) ?? 20
  }

  const optional = ['StorageConfig', 'S3StorageConfig', 'StorageLocation', 'BillingUrl', 'PollingIntervalMs']

  const missingEnv = (Object.keys(params) as Array<keyof Config>)
    .filter((key) => !optional.includes(key))
    .filter((key) => params[key] === undefined)
    .map((key) => envMap[key])

  if (missingEnv.length > 0) {
    throw Error(`Missing env variables: ${missingEnv.join(', ')}`)
  }

  return params as Config
})()

export default config
