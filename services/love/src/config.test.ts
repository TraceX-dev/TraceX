//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the PolyForm Shield License 1.0.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://polyformproject.org/licenses/shield/1.0.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

const originalEnv = { ...process.env }

function loadConfig (): { RecordingEnabled: boolean, TranscriptionEnabled: boolean, StorageLocation?: string } {
  return require('./config').default
}

beforeEach(() => {
  jest.resetModules()
  process.env = {
    ...originalEnv,
    ACCOUNTS_URL: 'http://account:3000',
    LIVEKIT_PROJECT: 'test',
    LIVEKIT_HOST: 'http://livekit:7880',
    LIVEKIT_API_KEY: 'key',
    LIVEKIT_API_SECRET: 'secret',
    SECRET: 'secret'
  }
  delete process.env.RECORDING_ENABLED
  delete process.env.TRANSCRIPTION_ENABLED
  delete process.env.STORAGE_LOCATION
})

afterEach(() => {
  process.env = originalEnv
  jest.resetModules()
})

describe('love feature switches', () => {
  it('enables recording and transcription by default', () => {
    const config = loadConfig()

    expect(config.RecordingEnabled).toBe(true)
    expect(config.TranscriptionEnabled).toBe(true)
  })

  it('disables a feature only when set to false', () => {
    process.env.RECORDING_ENABLED = 'false'
    process.env.TRANSCRIPTION_ENABLED = 'true'

    const config = loadConfig()

    expect(config.RecordingEnabled).toBe(false)
    expect(config.TranscriptionEnabled).toBe(true)
  })
})

describe('love storage location', () => {
  it('uses default datalake location when not set', () => {
    const config = loadConfig()

    expect(config.StorageLocation).toBeUndefined()
  })

  it('reads storage location from env', () => {
    process.env.STORAGE_LOCATION = 'weur'

    const config = loadConfig()

    expect(config.StorageLocation).toBe('weur')
  })
})
