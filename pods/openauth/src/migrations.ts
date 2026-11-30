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

/** Ordered schema migrations for the issuer's private PostgreSQL schema. */
export function getMigrations (): [string, string][] {
  return [getV1Migration(), getV2Migration(), getV3Migration(), getV4Migration()]
}

// Never modify a released migration. Add a new migration when changing the schema.
function getV1Migration (): [string, string] {
  return [
    'openauth_db_v1_init',
    `
    CREATE TABLE IF NOT EXISTS openauth.storage (
      key TEXT PRIMARY KEY, prefixes TEXT[] NOT NULL, value TEXT NOT NULL, expires_on BIGINT
    );
    CREATE INDEX IF NOT EXISTS openauth_storage_prefixes ON openauth.storage USING GIN (prefixes);

    CREATE TABLE IF NOT EXISTS openauth.client (
      id TEXT PRIMARY KEY, data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS openauth.connection (
      id TEXT PRIMARY KEY, account UUID NOT NULL, client_id TEXT NOT NULL,
      client_name TEXT NOT NULL, resource TEXT NOT NULL, account_token TEXT NOT NULL,
      created_on BIGINT NOT NULL, revoked_on BIGINT,
      -- NULL grants all accessible workspaces; a UUID restricts this connection to that workspace.
      workspace_id UUID
    );
    CREATE INDEX IF NOT EXISTS openauth_connection_account ON openauth.connection (account);

    CREATE TABLE IF NOT EXISTS openauth.access_token (
      hash TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES openauth.connection (id),
      expires_on BIGINT NOT NULL
    );
    `
  ]
}

function getV2Migration (): [string, string] {
  return [
    'openauth_db_v2_external_source',
    "ALTER TABLE openauth.connection ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'external';"
  ]
}

function getV3Migration (): [string, string] {
  return ['openauth_db_v3_token', 'ALTER TABLE openauth.access_token ADD COLUMN IF NOT EXISTS token TEXT;']
}

function getV4Migration (): [string, string] {
  return [
    'openauth_db_v4_legacy_connection_sources',
    `
    WITH legacy AS (
      SELECT connection.id,
        lower(regexp_replace(
          regexp_replace(connection.client_name COLLATE "C", '^[[:space:]]+|[[:space:]]+$', '', 'g'),
          '[[:space:]]+', '-', 'g'
        )) AS source
      FROM openauth.connection AS connection
      JOIN openauth.migrations AS migration ON migration.name = 'openauth_db_v2_external_source'
      -- Connections created after v2 can have an explicitly confirmed 'external' source.
      WHERE connection.source = 'external'
        AND connection.created_on < EXTRACT(EPOCH FROM migration.created_on AT TIME ZONE current_setting('TimeZone')) * 1000
    )
    UPDATE openauth.connection AS connection SET source = legacy.source
    FROM legacy
    WHERE connection.id = legacy.id AND legacy.source COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{0,63}$';
    `
  ]
}
