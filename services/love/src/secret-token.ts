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

import type { Doc, Ref, WorkspaceUuid } from '@hcengineering/core'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'

/** The parts of an opaque token that names a document and proves access to it: `<workspace>.<id>.<secret>`. */
export interface SecretToken<T extends Doc> {
  workspace: WorkspaceUuid
  id: Ref<T>
  secret: string
}

const TOKEN_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{24})\.([A-Za-z0-9_-]{43})$/

/** A new random secret: 256 bits, base64url. */
export function createSecret (): string {
  return randomBytes(32).toString('base64url')
}

/** The hash of a secret, the only form in which it is stored. */
export function hashSecret (secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

export function matchesSecretHash (secret: string, hash: string): boolean {
  const expected = Buffer.from(hash, 'hex')
  const actual = Buffer.from(hashSecret(secret), 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export function formatSecretToken<T extends Doc> (token: SecretToken<T>): string {
  return `${token.workspace}.${token.id}.${token.secret}`
}

/** Parse a token strictly; anything else is undefined. */
export function parseSecretToken<T extends Doc> (value: unknown): SecretToken<T> | undefined {
  if (typeof value !== 'string') return undefined
  const match = TOKEN_PATTERN.exec(value)
  if (match === null) return undefined
  return { workspace: match[1] as WorkspaceUuid, id: match[2] as Ref<T>, secret: match[3] }
}
