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

import { type WorkspaceUuid } from '@hcengineering/core'
import { getDBClient } from '@hcengineering/postgres'
import { type ExportResult } from './types'

/** Serialize transfers into a workspace across export service instances. */
export async function withWorkspaceExportLock (
  dbUrl: string,
  targetWorkspace: WorkspaceUuid,
  operation: () => Promise<ExportResult>
): Promise<ExportResult> {
  const reference = getDBClient(dbUrl)
  try {
    const pool = await reference.getClient()
    return await pool.begin(async (connection) => {
      // The callback performs work through the transactor while this transaction owns the lock.
      await connection.unsafe('SET LOCAL idle_in_transaction_session_timeout = 0')
      await connection.unsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `workspace-export:${targetWorkspace}`
      ])
      return await operation()
    })
  } finally {
    reference.close()
  }
}
