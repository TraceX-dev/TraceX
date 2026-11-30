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

import { systemAccountUuid, type PersonUuid } from '@hcengineering/core'
import type { ResolvedAccessToken } from '@hcengineering/openauth-client'
import { decodeToken, generateToken } from '@hcengineering/server-token'
import { createMcpTokenVerifier } from '../auth'
import type { McpConfig } from '../config'

const config: McpConfig = {
  AccountsURL: 'http://accounts.test',
  ServerSecret: 'test-only',
  CollaboratorURL: 'http://collaborator.test',
  Port: 4020,
  ServiceID: 'test',
  WorkspaceClientCacheMs: 60_000,
  OAuthIssuerURL: 'https://auth.test/oauth',
  OAuthInternalURL: 'http://auth-internal.test/oauth',
  OAuthResourceURL: 'https://mcp.test/mcp',
  OAuthAllowHttp: false
}

const account = '00000000-0000-4000-8000-000000000002' as PersonUuid
const accountToken = generateToken(
  account,
  undefined,
  {
    externalConnectionId: 'connection-id',
    socialId: 'external-id'
  },
  config.ServerSecret
)

describe('opaque MCP OAuth tokens', () => {
  const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
  const originalFetch = global.fetch
  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock
  })
  afterEach(() => {
    global.fetch = originalFetch
  })

  function resolved (resource = config.OAuthResourceURL, workspaceId: string | null = null): Response {
    const value: ResolvedAccessToken = {
      connectionId: 'connection-id',
      account,
      accountToken,
      clientId: 'client-id',
      resource,
      workspaceId,
      expiresAt: Math.floor(Date.now() / 1000) + 300
    }
    return Response.json(value)
  }

  it('authenticates the internal exchange with a short-lived service token', async () => {
    fetchMock.mockResolvedValue(resolved())
    const result = await createMcpTokenVerifier(config).verifyAccessToken('opaque-client-token')
    expect(result.resource?.toString()).toBe(config.OAuthResourceURL)
    expect(result.extra?.accountToken).toBe(accountToken)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${config.OAuthInternalURL}/internal/resolve`)
    const serviceToken = String(new Headers(options?.headers).get('Authorization')).slice('Bearer '.length)
    const service = decodeToken(serviceToken, true, config.ServerSecret)
    expect(service.account).toBe(systemAccountUuid)
    expect(service.extra?.service).toBe('mcp-oauth')
    expect(service.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 60)
    expect(JSON.parse(String(options?.body))).toEqual({
      token: 'opaque-client-token',
      resource: config.OAuthResourceURL
    })
  })

  it('checks every request again and rejects a revoked token without a legacy-token fallback', async () => {
    fetchMock.mockResolvedValueOnce(resolved()).mockResolvedValueOnce(new Response(null, { status: 401 }))
    const verifier = createMcpTokenVerifier(config)
    await verifier.verifyAccessToken('same-client-token')
    await expect(verifier.verifyAccessToken('same-client-token')).rejects.toThrow('Invalid or revoked')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('propagates the workspace grant and rejects responses without an explicit grant scope', async () => {
    const workspaceId = '00000000-0000-4000-8000-000000000001'
    const verifier = createMcpTokenVerifier(config)
    fetchMock.mockResolvedValueOnce(resolved(config.OAuthResourceURL, workspaceId))
    expect((await verifier.verifyAccessToken('scoped-token')).extra?.workspaceId).toBe(workspaceId)
    const incomplete: Partial<ResolvedAccessToken> = await resolved().json()
    delete incomplete.workspaceId
    fetchMock.mockResolvedValueOnce(Response.json(incomplete))
    await expect(verifier.verifyAccessToken('incomplete-token')).rejects.toThrow('Invalid response')
  })

  it('rejects another resource and does not treat issuer outages as expired credentials', async () => {
    const verifier = createMcpTokenVerifier(config)
    fetchMock.mockResolvedValueOnce(resolved('https://staging.test/mcp'))
    await expect(verifier.verifyAccessToken('client-token')).rejects.toThrow('Invalid response')
    fetchMock.mockResolvedValueOnce(new Response('internal-sensitive-details', { status: 500 }))
    await expect(verifier.verifyAccessToken('client-token')).rejects.toThrow('authorization service is unavailable')
  })

  it('checks the returned delegation signature and connection', async () => {
    const verifier = createMcpTokenVerifier(config)
    const access: ResolvedAccessToken = await resolved().json()
    fetchMock.mockResolvedValueOnce(Response.json({ ...access, accountToken: 'invalid-token' }))
    fetchMock.mockResolvedValueOnce(Response.json({ ...access, connectionId: 'other-connection' }))
    await expect(verifier.verifyAccessToken('client-token')).rejects.toThrow('Invalid response')
    await expect(verifier.verifyAccessToken('client-token')).rejects.toThrow('Invalid response')
  })

  it('rejects an older delegation without the signed author claim', async () => {
    const access: ResolvedAccessToken = await resolved().json()
    const oldToken = generateToken(
      account,
      undefined,
      { externalConnectionId: access.connectionId, externalSource: 'codex' },
      config.ServerSecret
    )
    fetchMock.mockResolvedValueOnce(Response.json({ ...access, accountToken: oldToken }))

    await expect(createMcpTokenVerifier(config).verifyAccessToken('client-token')).rejects.toThrow('Invalid response')
  })
})
