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

import type { MeasureContext } from '@hcengineering/core'
import { tools } from '@hcengineering/ai-tools'
import { McpServer } from '@modelcontextprotocol/server'
import { get, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { McpConfig } from '../config'
import type { TraceXAuthInfo } from '../auth'
import { createMcpServer, createServer, toToolResult } from '../server'
import type { WorkspaceManager } from '../workspace'

interface JsonSchemaSummary {
  properties?: Record<string, unknown>
  required?: string[]
}

function readInputJsonSchema (inputSchema: unknown): JsonSchemaSummary {
  const standard = inputSchema as {
    '~standard': { jsonSchema: { input: () => JsonSchemaSummary } }
  }
  return standard['~standard'].jsonSchema.input()
}

jest.mock('@hcengineering/ai-tools', () => ({ tools: [] }))

describe('MCP tool naming', () => {
  it('registers human-readable titles separately from tool identifiers', async () => {
    const tool: (typeof tools)[number] = {
      name: 'card_get',
      title: 'Get card',
      description: 'Read a card',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => ({ ok: true, output: {} })
    }
    const auth: Partial<TraceXAuthInfo> = { resource: new URL('https://mcp.test/mcp') }
    const manager: Partial<WorkspaceManager> = {}
    const context: Partial<MeasureContext> = {}
    const register = jest.spyOn(McpServer.prototype, 'registerTool')
    let server: McpServer | undefined
    tools.push(tool)

    try {
      server = createMcpServer(auth as TraceXAuthInfo, manager as WorkspaceManager, context as MeasureContext)

      expect(register).toHaveBeenCalledWith(
        'card_get',
        expect.objectContaining({ title: 'Get card' }),
        expect.any(Function)
      )
      expect(register).toHaveBeenCalledWith(
        'my_workspaces',
        expect.objectContaining({ title: 'List accessible workspaces' }),
        expect.any(Function)
      )
      expect(register).toHaveBeenCalledWith(
        'card_list_enums',
        expect.objectContaining({ annotations: expect.objectContaining({ readOnlyHint: true }) }),
        expect.any(Function)
      )
      expect(register).toHaveBeenCalledWith(
        'card_type_list_views',
        expect.objectContaining({ annotations: expect.objectContaining({ readOnlyHint: true }) }),
        expect.any(Function)
      )
      for (const name of [
        'card_create_enum',
        'card_type_create',
        'card_type_set_icon',
        'card_type_add_field',
        'card_type_rename_field',
        'card_type_set_field_visibility',
        'card_type_set_field_automation_only',
        'card_type_convert_field_to_checkbox',
        'card_type_set_field_default',
        'card_type_set_field_identifier_format',
        'card_type_set_field_required',
        'card_type_move_field',
        'card_type_create_relation',
        'card_type_create_tag',
        'card_type_set_tag_parent',
        'card_type_set_view_fields',
        'card_type_add_default_discussion',
        'process_rename',
        'process_edit_actions'
      ]) {
        expect(register).toHaveBeenCalledWith(
          name,
          expect.objectContaining({ annotations: expect.objectContaining({ readOnlyHint: false }) }),
          expect.any(Function)
        )
      }
      const packageTools = register.mock.calls.filter(([name]) => name.startsWith('package_'))
      expect(packageTools.map(([name]) => name).sort()).toEqual([
        'package_add_dependency',
        'package_attach_processes',
        'package_authoring_guide',
        'package_contracts',
        'package_create_version_draft',
        'package_delete_draft',
        'package_edit_card_draft',
        'package_get_draft',
        'package_inspect',
        'package_inspect_installed',
        'package_install_draft',
        'package_installed',
        'package_list_drafts',
        'package_releases',
        'package_save_draft',
        'package_search',
        'package_validate'
      ])
      for (const [name, definition] of packageTools) {
        expect(name).toMatch(/^[a-z][a-z0-9_]+$/)
        expect(definition.title).toEqual(expect.any(String))
        expect(definition.title?.length).toBeGreaterThan(0)
        const writes = [
          'package_save_draft',
          'package_create_version_draft',
          'package_delete_draft',
          'package_edit_card_draft',
          'package_add_dependency',
          'package_attach_processes',
          'package_install_draft'
        ].includes(name)
        expect(definition.annotations).toEqual({
          readOnlyHint: !writes,
          destructiveHint: [
            'package_save_draft',
            'package_add_dependency',
            'package_edit_card_draft',
            'package_delete_draft'
          ].includes(name),
          idempotentHint:
            !writes || ['package_attach_processes', 'package_delete_draft', 'package_install_draft'].includes(name)
        })
        expect(JSON.stringify(definition)).not.toMatch(/(?:package|my|card)\.[a-z_]+/)
      }
    } finally {
      tools.pop()
      register.mockRestore()
      await server?.close()
    }
  })

  it('returns accepted false output as structured content', () => {
    const tool: Partial<Parameters<typeof toToolResult>[0]> = {
      name: 'process_complete_task',
      outputSchema: {}
    }
    const output = {
      accepted: false,
      error: {
        code: 'input_invalid',
        message: 'Correct the invalid or unknown inputs and retry.',
        details: { invalid: [{ key: 'typo', reason: 'not_requested', message: 'Not requested' }] }
      }
    }
    const result: Parameters<typeof toToolResult>[1] = { ok: true, output }
    const response = toToolResult(tool as Parameters<typeof toToolResult>[0], result)

    expect(response.isError).toBeUndefined()
    expect(response.structuredContent).toEqual(output)
    expect(response.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify(output, null, 2)
      }
    ])
  })

  it('returns failures without output schema as MCP errors', () => {
    const tool: Partial<Parameters<typeof toToolResult>[0]> = { name: 'process_complete_task' }
    const error = { code: 'input_invalid', message: 'Invalid input' }
    const output = toToolResult(tool as Parameters<typeof toToolResult>[0], { ok: false, error })

    expect(output.isError).toBe(true)
    expect(output.structuredContent).toBeUndefined()
    expect(output.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({ error }, null, 2)
      }
    ])
  })

  it('registers training tools with workspace input, titles and annotations', async () => {
    const actual = jest.requireActual<{
      trainingTools: Array<(typeof tools)[number]>
    }>('@hcengineering/ai-tools')
    expect(actual.trainingTools).toHaveLength(21)
    const auth: Partial<TraceXAuthInfo> = { resource: new URL('https://mcp.test/mcp') }
    const manager: Partial<WorkspaceManager> = {}
    const context: Partial<MeasureContext> = {}
    const register = jest.spyOn(McpServer.prototype, 'registerTool')
    let server: McpServer | undefined
    tools.push(...actual.trainingTools)
    try {
      server = createMcpServer(auth as TraceXAuthInfo, manager as WorkspaceManager, context as MeasureContext)
      const trainingCalls = register.mock.calls.filter(([name]) => String(name).startsWith('training_'))
      expect(trainingCalls).toHaveLength(21)
      for (const [name, definition] of trainingCalls) {
        expect(name).toMatch(/^training_[a-z_]+$/)
        expect(definition.title?.length).toBeGreaterThan(0)
        expect(definition.annotations?.readOnlyHint).toBeDefined()
        const schema = readInputJsonSchema(definition.inputSchema)
        expect(schema.properties).toHaveProperty('workspace')
        expect(schema.required).toContain('workspace')
      }
    } finally {
      tools.splice(tools.length - actual.trainingTools.length)
      register.mockRestore()
      await server?.close()
    }
  })

  it.each([
    ['input_format_error', 'not_applied'],
    ['STALE_REFERENCE', 'unknown']
  ])('preserves collaborative error metadata for %s', (code, outcome) => {
    const tool: Partial<Parameters<typeof toToolResult>[0]> = { name: 'collab_apply' }
    const result: Parameters<typeof toToolResult>[1] = {
      ok: false,
      error: { code, message: 'Cannot apply changes' }
    }
    const output = toToolResult(tool as Parameters<typeof toToolResult>[0], result)

    expect(output.isError).toBe(true)
    expect(output.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({ error: { outcome, code, message: 'Cannot apply changes', retryable: false } }, null, 2)
      }
    ])
  })
})

describe.each(['/mcp', '/services/mcp'])('MCP HTTP routing at %s', (path) => {
  const config: McpConfig = {
    AccountsURL: 'http://accounts.internal',
    ServerSecret: 'test-only',
    CollaboratorURL: 'http://collaborator.internal',
    Port: 0,
    ServiceID: 'test',
    WorkspaceClientCacheMs: 0,
    OAuthIssuerURL: 'https://stage.example.test/oauth',
    OAuthInternalURL: 'http://openauth.internal:3001/oauth',
    OAuthResourceURL: `https://stage.example.test${path}`,
    OAuthAllowHttp: false
  }
  let server: Server | undefined
  let address: string

  beforeAll(async () => {
    const manager: Partial<WorkspaceManager> = {}
    const context: Partial<MeasureContext> = { error: jest.fn() }
    const app = createServer(config, manager as WorkspaceManager, context as MeasureContext)
    server = await new Promise<Server>((resolve, reject) => {
      const listening = app.listen(0, '127.0.0.1', () => {
        resolve(listening)
      })
      listening.once('error', reject)
    })
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    if (server !== undefined) {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server?.close((error) => {
          error !== undefined ? reject(error) : resolve()
        })
      )
    }
  })

  async function request (route: string): Promise<Response> {
    // Native HTTP preserves the proxy's Host header; fetch replaces it with the loopback host.
    return await new Promise<Response>((resolve, reject) => {
      const request = get(`${address}${route}`, { headers: { Host: 'stage.example.test' } }, (response) => {
        const headers = new Headers()
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) {
            for (const entry of value) headers.append(name, entry)
          } else if (value !== undefined) headers.set(name, value)
        }
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          body += chunk
        })
        response.once('error', reject)
        response.once('end', () => {
          resolve(new Response(body, { status: response.statusCode, headers }))
        })
      })
      request.once('error', reject)
    })
  }

  it('advertises discovery at the domain root for the configured resource path', async () => {
    const unauthorized = await request(path)
    expect(unauthorized.status).toBe(401)
    const metadataPath = `/.well-known/oauth-protected-resource${path}`
    expect(unauthorized.headers.get('WWW-Authenticate')).toContain(`https://stage.example.test${metadataPath}`)
    const discovery = await request(metadataPath)
    expect(discovery.status).toBe(200)
    expect(await discovery.json()).toMatchObject({
      resource: config.OAuthResourceURL,
      authorization_servers: [config.OAuthIssuerURL]
    })
    if (path !== '/mcp') expect((await request('/mcp')).status).toBe(404)
  })
})
