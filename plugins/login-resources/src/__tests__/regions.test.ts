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

import { findRegionByLink, type LoginRegion } from '../regions'

const regions: LoginRegion[] = [
  { id: 'eu', title: 'Europe', server: 'https://app.tracex.co' },
  { id: 'us', title: 'United States', server: 'https://app-us.tracex.co' }
]

describe('findRegionByLink', () => {
  test.each([
    { link: 'https://app-us.tracex.co/login/join?inviteId=1', expected: 'us' },
    { link: '  https://app.tracex.co/login/join?inviteId=1  ', expected: 'eu' },
    { link: 'app-us.tracex.co/login/join', expected: 'us' },
    { link: 'https://app-us.tracex.co.example.com/login/join', expected: undefined },
    { link: 'https://example.com/?u=app-us.tracex.co', expected: undefined },
    { link: 'not a link', expected: undefined },
    { link: '', expected: undefined }
  ])('$link', ({ link, expected }) => {
    expect(findRegionByLink(link, regions)?.id).toBe(expected)
  })
})
