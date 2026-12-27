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


import { findRegionByServer, getCustomPartition, getInvitePath, parseRegions, RegionConfig } from '../../main/regions'

const eu: RegionConfig = { id: 'eu', title: 'Europe', server: 'https://app.tracex.co', partition: 'persist:huly' }
const us: RegionConfig = {
  id: 'us',
  title: 'United States',
  server: 'https://app-us.tracex.co',
  partition: 'persist:tracex-us'
}

describe('regions', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('valid regions are parsed and sanitized', () => {
    expect(parseRegions([{ ...eu, server: 'https://app.tracex.co/' }, us])).toEqual([eu, us])
  })

  test.each([
    { name: 'http server', region: { ...us, server: 'http://app-us.tracex.co' } },
    { name: 'broken server', region: { ...us, server: 'app-us' } },
    { name: 'reserved id', region: { ...us, id: 'custom' } },
    { name: 'in-memory partition', region: { ...us, partition: 'tracex-us' } },
    { name: 'duplicated id', region: { ...us, id: 'eu' } },
    { name: 'duplicated partition', region: { ...us, partition: 'persist:huly' } },
    { name: 'null', region: null }
  ])('invalid region is skipped: $name', ({ region }) => {
    expect(parseRegions([eu, region])).toEqual([eu])
  })

  test('missing regions', () => {
    expect(parseRegions(undefined)).toEqual([])
  })

  test('region is found by server', () => {
    expect(findRegionByServer([eu, us], 'https://APP-US.tracex.co//')).toEqual(us)
    expect(findRegionByServer([eu, us], 'https://app.tracex.co.example.com')).toBeUndefined()
  })

  test('custom partition is stable and unique for a server', () => {
    expect(getCustomPartition('https://a.example.com/')).toBe(getCustomPartition('https://a.example.com'))
    expect(getCustomPartition('https://a.example.com')).not.toBe(getCustomPartition('https://b.example.com'))
  })

  test.each([
    { link: 'https://app-us.tracex.co/login/join?inviteId=1&navigateUrl=%7B%7D', expected: '/login/join?inviteId=1&navigateUrl=%7B%7D' },
    { link: ' app-us.tracex.co/login/join?inviteId=1 ', expected: '/login/join?inviteId=1' },
    { link: 'https://app.tracex.co/login/join?inviteId=1', expected: undefined },
    { link: 'http://app-us.tracex.co/login/join?inviteId=1', expected: undefined },
    { link: 'https://app-us.tracex.co/login/join', expected: undefined },
    { link: 'https://app-us.tracex.co/workbench/ws?inviteId=1', expected: undefined },
    { link: '', expected: undefined }
  ])('invite path: $link', ({ link, expected }) => {
    expect(getInvitePath(us, link)).toBe(expected)
  })
})
