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

const COMMON_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'accelerometer=(), geolocation=(), gyroscope=(), payment=(), usb=()'
}

const GUEST_PAGE_HEADERS: Record<string, string> = {
  ...COMMON_HEADERS,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy':
    'accelerometer=(), camera=(self), display-capture=(), geolocation=(), gyroscope=(), microphone=(self), payment=(), usb=()',
  'Content-Security-Policy': [
    "script-src 'self' 'wasm-unsafe-eval' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

/**
 * Security headers of a page or file. The page for guests of meetings gets stricter ones, except when it is opened
 * by a link with a token in the query: members continue from there to the workbench without loading a new page.
 */
export function getSecurityHeaders (path: string, query: Record<string, unknown>): Record<string, string> {
  const isGuestPage = path.split('/').find((it) => it !== '') === 'meetings' && query.guestToken === undefined
  return isGuestPage ? GUEST_PAGE_HEADERS : COMMON_HEADERS
}
