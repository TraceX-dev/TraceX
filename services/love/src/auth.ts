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

import { isWorkspaceLoginInfo, type WorkspaceLoginInfo } from '@hcengineering/account-client'
import { AccountRole, roleOrder, type Ref, type WorkspaceUuid } from '@hcengineering/core'
import type { MeetingMinutes } from '@hcengineering/love'
import { getAccountClient } from '@hcengineering/server-client'
import { decodeToken, readToken } from '@hcengineering/server-token'
import type { Request, Response } from 'express'
import { isAnonymousToken } from './utils'

export type LoginInfoLoader = (token: string) => Promise<unknown>

const loadLoginInfo: LoginInfoLoader = async (token) => await getAccountClient(token).getLoginInfoByToken()

export interface MemberRequest {
  meetingId: Ref<MeetingMinutes>
  workspaceId: WorkspaceUuid
  loginInfo: WorkspaceLoginInfo
}

/**
 * Authorize a request from a workspace member: a valid token of the workspace, not an anonymous
 * guest, with at least `minRole` in the workspace as the account service reports it now.
 * Sends the error response and returns undefined when the request is not authorized.
 */
export async function requireMember (
  req: Request,
  res: Response,
  minRole: AccountRole,
  getLoginInfo: LoginInfoLoader = loadLoginInfo
): Promise<MemberRequest | undefined> {
  const meetingId: Ref<MeetingMinutes> = req.body?.meetingId
  if (typeof meetingId !== 'string' || meetingId === '') {
    res.status(400).send()
    return undefined
  }

  const token = readToken(req.headers)
  if (token === undefined) {
    res.status(401).send()
    return undefined
  }

  let decoded
  try {
    decoded = decodeToken(token)
  } catch {
    res.status(401).send()
    return undefined
  }
  if (decoded.workspace == null || isAnonymousToken(decoded)) {
    res.status(401).send()
    return undefined
  }

  let loginInfo: unknown
  try {
    loginInfo = await getLoginInfo(token)
  } catch (err: any) {
    // A platform status is the answer of the account service: it refused the token.
    // Anything else means the account service could not be asked, which is not the caller's fault.
    res.status(typeof err?.status?.code === 'string' ? 401 : 503).send()
    return undefined
  }

  // The account service may substitute the shared read-only guest for an account that is not a member
  // of the workspace, so the account and the workspace must be exactly the ones of the token.
  // A token on behalf of another account names it in `sub`, and the account service answers for that account.
  const tokenAccount = decoded.sub ?? decoded.account
  if (
    !isWorkspaceLoginInfo(loginInfo as any) ||
    (loginInfo as WorkspaceLoginInfo).account !== tokenAccount ||
    (loginInfo as WorkspaceLoginInfo).workspace !== decoded.workspace
  ) {
    res.status(401).send()
    return undefined
  }

  const info = loginInfo as WorkspaceLoginInfo
  if ((roleOrder[info.role] ?? -1) < roleOrder[minRole]) {
    res.status(403).send()
    return undefined
  }

  return { meetingId, workspaceId: decoded.workspace, loginInfo: info }
}
