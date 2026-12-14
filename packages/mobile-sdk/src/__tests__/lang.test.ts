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

import { readFileSync } from 'fs'
import { join } from 'path'

import { addStringsLoader } from '@hcengineering/platform'

import { addStringsBundle, type StringsBundle } from '../i18n'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  addStringsLoader: jest.fn()
}))

const { collect } = require('../../scripts/export-lang')

const langDir = join(__dirname, '../../lang')

describe('exported translations', () => {
  it('are up to date with the plugin translation files (run "rushx lang" to update)', () => {
    const files = collect() as Record<string, string>
    for (const [name, content] of Object.entries(files)) {
      expect({ name, upToDate: readFileSync(join(langDir, name), 'utf8') === content }).toEqual({
        name,
        upToDate: true
      })
    }
  })

  it('contain the notification texts in English and French', () => {
    const en = JSON.parse(readFileSync(join(langDir, 'en.json'), 'utf8')) as StringsBundle
    const fr = JSON.parse(readFileSync(join(langDir, 'fr.json'), 'utf8')) as StringsBundle
    const plugins = JSON.parse(readFileSync(join(langDir, 'plugins.json'), 'utf8')) as string[]

    expect(plugins).toEqual(expect.arrayContaining(['activity', 'chunter', 'core', 'documents', 'notification']))
    expect(Object.keys(en).sort()).toEqual(plugins)
    expect(typeof (en.notification.string as Record<string, string>).NoNotifications).toBe('string')
    expect(typeof (fr.notification.string as Record<string, string>).NoNotifications).toBe('string')
  })
})

describe('addStringsBundle', () => {
  const bundle: StringsBundle = { chunter: { string: { Message: 'Message' } }, core: { string: { Name: 'Name' } } }

  beforeEach(() => {
    ;(addStringsLoader as jest.Mock).mockClear()
  })

  it('registers a loader per plugin and loads a language once', async () => {
    const load = jest.fn(async () => bundle)
    addStringsBundle(['chunter', 'core', 'missing'], load)

    const calls = (addStringsLoader as jest.Mock).mock.calls
    expect(calls.map((call) => call[0])).toEqual(['chunter', 'core', 'missing'])
    expect(await calls[0][1]('en')).toEqual(bundle.chunter)
    expect(await calls[1][1]('en')).toEqual(bundle.core)
    expect(await calls[2][1]('en')).toEqual({})
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith('en')
  })

  it('retries a language after a failed load', async () => {
    const load = jest.fn<Promise<StringsBundle>, [string]>()
    load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(bundle)
    addStringsBundle(['chunter'], load)
    const loader = (addStringsLoader as jest.Mock).mock.calls[0][1]

    await expect(loader('fr')).rejects.toThrow('offline')
    expect(await loader('fr')).toEqual(bundle.chunter)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
