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
import { getDBClient, type PostgresClientReference } from '@hcengineering/postgres'
import { withWorkspaceExportLock } from '../workspace/export-lock'
import { type ExportResult } from '../workspace/types'

jest.mock('@hcengineering/postgres', () => ({ getDBClient: jest.fn() }))

interface LockConnection {
  unsafe: jest.Mock<Promise<unknown[]>, [string, string[]?]>
}

describe('Workspace export lock', () => {
  const workspace = '11111111-1111-4111-8111-111111111111' as WorkspaceUuid
  const report: ExportResult = {
    success: true,
    exportedCount: 1,
    skippedCount: 0,
    errors: [],
    exportedDocuments: [],
    skippedDocuments: [],
    newVersionCount: 0
  }

  function setup (): { connection: LockConnection, close: jest.Mock } {
    const connection: LockConnection = {
      unsafe: jest.fn<Promise<unknown[]>, [string, string[]?]>().mockResolvedValue([])
    }
    const pool = {
      begin: async (operation: (client: LockConnection) => Promise<ExportResult>): Promise<ExportResult> =>
        await operation(connection)
    }
    const close = jest.fn()
    const reference: Pick<PostgresClientReference, 'getClient' | 'close'> = {
      getClient: async () => pool as unknown as Awaited<ReturnType<PostgresClientReference['getClient']>>,
      close
    }
    jest.mocked(getDBClient).mockReturnValue(reference as PostgresClientReference)
    return { connection, close }
  }

  it('does not start the transfer until the database grants the lock', async () => {
    const { connection, close } = setup()
    let grant: () => void = () => {
      throw new Error('Lock was not requested')
    }
    connection.unsafe.mockImplementation(async (sql) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        await new Promise<void>((resolve) => {
          grant = resolve
        })
      }
      return []
    })
    const operation = jest.fn(async () => report)
    const pending = withWorkspaceExportLock('postgres://test', workspace, operation)
    await Promise.resolve()
    await Promise.resolve()
    expect(operation).not.toHaveBeenCalled()
    grant()
    await expect(pending).resolves.toBe(report)
    expect(connection.unsafe).toHaveBeenLastCalledWith('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `workspace-export:${workspace}`
    ])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('propagates transfer failures and releases its database reference', async () => {
    const { close } = setup()
    const error = new Error('Transfer interrupted')
    await expect(
      withWorkspaceExportLock('postgres://test', workspace, async () => {
        throw error
      })
    ).rejects.toBe(error)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('does not transfer without the lock when acquisition fails', async () => {
    const { connection, close } = setup()
    connection.unsafe.mockRejectedValue(new Error('Database unavailable'))
    const operation = jest.fn(async () => report)
    await expect(withWorkspaceExportLock('postgres://test', workspace, operation)).rejects.toThrow(
      'Database unavailable'
    )
    expect(operation).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })
})
