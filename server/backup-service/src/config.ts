//
// Copyright © 2022 Hardcore Engineering Inc.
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

import { type BackupConfig } from '@hcengineering/server-backup'

interface Config extends Omit<BackupConfig, 'Token'> {
  AccountsURL: string
  AccountsDbURL: string
  AccountsDbNS: string
  ServiceID: string
  Secret: string

  Interval: number // Timeout in seconds
  CoolDown: number
  Timeout: number // Timeout in seconds
  BucketName: string
  Storage: string // A bucket storage config
  WorkspaceStorage: string // A workspace storage config

  SkipWorkspaces: string
  SkipBlobContentTypes: string[]
  BlobDownloadLimit: number | undefined

  DbURL: string

  Region: string
}

const envMap: { [key in keyof Config]: string } = {
  AccountsURL: 'ACCOUNTS_URL',
  AccountsDbURL: 'ACCOUNTS_DB_URL',
  AccountsDbNS: 'ACCOUNTS_NS',
  ServiceID: 'SERVICE_ID',
  Secret: 'SECRET',
  BucketName: 'BUCKET_NAME',
  Interval: 'INTERVAL',
  CoolDown: 'COOL_DOWN',
  Timeout: 'TIMEOUT',
  DbURL: 'DB_URL',
  SkipWorkspaces: 'SKIP_WORKSPACES',
  SkipBlobContentTypes: 'SKIP_BLOB_CONTENT_TYPES',
  BlobDownloadLimit: 'BLOB_DOWNLOAD_LIMIT_MIB',
  Storage: 'STORAGE',
  WorkspaceStorage: 'WORKSPACE_STORAGE',
  Region: 'REGION',
  Parallel: 'PARALLEL',
  KeepSnapshots: 'KEEP_SNAPSHOTS'
}

const required: Array<keyof Config> = [
  'AccountsURL',
  'AccountsDbURL',
  'Secret',
  'ServiceID',
  'BucketName',
  'DbURL',
  'Storage',
  'WorkspaceStorage'
]

function parseOptionalInt (envName: string): number | undefined {
  const raw = process.env[envName]?.trim() ?? ''
  if (raw === '') return undefined

  const digits = raw.startsWith('-') ? raw.slice(1) : raw
  if (digits.length === 0 || [...digits].some((digit) => digit < '0' || digit > '9')) {
    throw new Error(`${envName} must be an integer`)
  }

  const value = parseInt(raw, 10)
  return value === 0 ? undefined : value
}

function ensureNonNegative (envName: string, value: number | undefined): number | undefined {
  if (value !== undefined && value < 0) {
    throw new Error(`${envName} must be non-negative`)
  }
  return value
}

export const config: () => Config = () => {
  const params: Partial<Config> = {
    AccountsURL: process.env[envMap.AccountsURL],
    AccountsDbURL: process.env[envMap.AccountsDbURL],
    AccountsDbNS: process.env[envMap.AccountsDbNS],
    Secret: process.env[envMap.Secret],
    BucketName: process.env[envMap.BucketName] ?? 'backups',
    ServiceID: process.env[envMap.ServiceID] ?? 'backup-service',
    Interval: parseInt(process.env[envMap.Interval] ?? '3600'),
    Timeout: parseInt(process.env[envMap.Timeout] ?? '3600'),
    CoolDown: parseInt(process.env[envMap.CoolDown] ?? '300'),
    DbURL: process.env[envMap.DbURL],
    SkipWorkspaces: process.env[envMap.SkipWorkspaces] ?? '',
    SkipBlobContentTypes: (process.env[envMap.SkipBlobContentTypes] ?? '')
      .split(',')
      .map((contentType) => contentType.trim())
      .filter((contentType) => contentType.length > 0),
    BlobDownloadLimit: ensureNonNegative(envMap.BlobDownloadLimit, parseOptionalInt(envMap.BlobDownloadLimit)),
    WorkspaceStorage: process.env[envMap.WorkspaceStorage],
    Storage: process.env[envMap.Storage],
    Region: process.env[envMap.Region] ?? '',
    Parallel: parseInt(process.env[envMap.Parallel] ?? '1'),
    KeepSnapshots: parseInt(process.env[envMap.KeepSnapshots] ?? '84')
  }

  const missingEnv = required.filter((key) => params[key] === undefined).map((key) => envMap[key])

  if (missingEnv.length > 0) {
    throw Error(`Missing env variables: ${missingEnv.join(', ')}`)
  }

  return params as Config
}
