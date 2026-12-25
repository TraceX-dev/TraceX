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

import { getSecurityHeaders } from '../security-headers'

describe('getSecurityHeaders', () => {
  it.each(['/meetings', '/meetings/', '//meetings'])(
    'does not let other sites learn or embed the guest page: %s',
    (path) => {
      const headers = getSecurityHeaders(path, {})
      expect(headers['Referrer-Policy']).toBe('no-referrer')
      expect(headers['X-Frame-Options']).toBe('DENY')
      expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'")
      expect(headers['Content-Security-Policy']).toContain("script-src 'self'")
      expect(headers['Content-Security-Policy']).not.toContain("'unsafe-eval'")
      expect(headers['Permissions-Policy']).toContain('camera=(self)')
      expect(headers['Permissions-Policy']).toContain('microphone=(self)')
    }
  )

  it.each([
    ['/', {}],
    ['/workbench/meetings', {}],
    ['/meetings-archive', {}],
    ['/meetings', { guestToken: 'token' }]
  ])('keeps the common headers elsewhere: %s', (path, query) => {
    const headers = getSecurityHeaders(path, query)
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['X-Frame-Options']).toBe('SAMEORIGIN')
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['Content-Security-Policy']).toBeUndefined()
  })
})
