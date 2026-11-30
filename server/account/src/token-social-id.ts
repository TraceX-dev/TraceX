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

import { externalIdentityValue, SocialIdType, type AccountUuid, type PersonId } from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import type { AccountDB } from './types'

/** Validates the author bound to a signed token. */
export async function resolveTokenSocialId (
  db: AccountDB,
  account: AccountUuid,
  extra: Record<string, unknown> | undefined
): Promise<PersonId | undefined> {
  const socialId = extra?.socialId
  if (socialId === undefined) return undefined
  const source = extra?.externalSource
  if (typeof socialId !== 'string' || socialId === '' || (source !== undefined && typeof source !== 'string')) {
    throw new PlatformError(new Status(Severity.ERROR, platform.status.Unauthorized, {}))
  }
  const identity = await db.socialId.findOne({
    _id: socialId as PersonId,
    personUuid: account,
    ...(source === undefined ? {} : { type: SocialIdType.EXTERNAL, value: externalIdentityValue(account, source) }),
    isDeleted: { $ne: true },
    verifiedOn: { $gt: 0 }
  })
  if (identity === null) throw new PlatformError(new Status(Severity.ERROR, platform.status.Unauthorized, {}))
  return identity._id
}
