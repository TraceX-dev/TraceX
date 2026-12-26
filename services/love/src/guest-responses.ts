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

import type { Response } from 'express'
import type { LobbyFailure, LobbyResult } from './guest-lobby'

const FAILURE_STATUS: Record<LobbyFailure, number> = {
  'invalid-invite': 404,
  'invalid-session': 401,
  'not-started': 409,
  removed: 403,
  'try-later': 429,
  'lobby-full': 409,
  'meeting-full': 409,
  'not-in-meeting': 403,
  'not-found': 404,
  'already-decided': 409
}

export function sendLobbyResult (res: Response, result: LobbyResult<unknown>): void {
  if (!result.ok) {
    res.status(FAILURE_STATUS[result.failure]).send({ error: result.failure })
    return
  }
  res.send(result.value)
}
