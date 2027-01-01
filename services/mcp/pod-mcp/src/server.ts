//
// Copyright © 2026 TraceX.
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

import { type PlatformContext } from '@hcengineering/ai-core'
import { tools } from '@hcengineering/ai-tools'
import { type MeasureContext } from '@hcengineering/core'
import {
  createMcpExpressApp,
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthMetadataRouter,
  requireBearerAuth
} from '@modelcontextprotocol/express'
import { toNodeHandler } from '@modelcontextprotocol/node'
import {
  createMcpHandler,
  fromJsonSchema,
  McpServer,
  type AuthInfo,
  type CallToolResult
} from '@modelcontextprotocol/server'
import cors from 'cors'
import express, { type Express } from 'express'
import { type Server } from 'http'

import { type McpConfig } from './config'
import { createMcpTokenVerifier, type TraceXAuthInfo } from './auth'
import { jsonStructuredText, jsonText } from './mcp'
import { registerCardEnumTools } from './tools/card/enums'
import { registerCardTypeDefinitionTools } from './tools/card/type-definitions'
import { registerCardTypeTools } from './tools/card/type-fields'
import { registerCardTypeRelationTool } from './tools/card/type-relations'
import { registerCardTypeSettingsTools } from './tools/card/type-settings'
import { registerCardTypeTagTools } from './tools/card/type-tags'
import { registerCardVersionTools } from './tools/card/versions'
import { adaptCardTool } from './tools/card/card-adapters'
import { registerMeWorkspacesTool } from './tools/me/workspaces'
import { PROCESS_EDIT_ACTIONS_TOOL, registerProcessActionTools } from './tools/process/actions'
import { meWorkspacesToolId } from './tools/me/tool-ids'
import {
  packageAddDependencyToolId,
  packageAttachProcessesToolId,
  packageAuthoringGuideToolId,
  packageDeleteDraftToolId,
  packageGetDraftToolId,
  packageInstallDraftToolId,
  packageListDraftsToolId
} from './tools/package/tool-ids'
import type { WorkspaceConnection, WorkspaceManager } from './workspace'
import { registerPackageAuthoringTools } from './package-authoring'
import { createPackageAuthorizer, type PackageAuthorizer } from './package-authoring-access'

const SERVER_NAME = 'tracex-mcp'
const SERVER_VERSION = '0.1.0'
const CURRENT_CARD_MODEL_TOOLS = new Set([
  'card_list_master_tags',
  'card_master_tag_details',
  'card_create',
  'card_update',
  'card_change_type',
  'process_card_actions',
  'process_complete_task',
  'process_decide_approval',
  'process_trigger_event',
  'process_rollback'
])
const SERVER_INSTRUCTIONS = `Use only authorized TraceX workspaces. Never request or expose tokens. Discover IDs and fields through read-only tools and follow their schemas. Mutate only with user intent, reload existing objects, respect readonly/history errors and report the target workspace.

Call ${meWorkspacesToolId} to discover workspaces authorized by this connection. A connection may be restricted to one workspace. Every other tool requires the exact workspace ID returned by ${meWorkspacesToolId}. There is no implicit current or last-used workspace. When the intended workspace is ambiguous, ask the user before proceeding. Do not guess from duplicate workspace or object names. State the target workspace when reporting changes.
For packages, read ${packageAuthoringGuideToolId}, then only relevant sections and installed contracts. Find an existing private draft by name with ${packageListDraftsToolId} when its ID is unknown. Own technical choices; do not ask managers to select triggers, storage keys or process architecture. Record reasonable assumptions in the draft review. Ask concise business questions only for material contradictions, outcome-changing missing rules or unconfirmed required capabilities. Search reusable packages before new logic; never invent APIs or runtime behavior. Follow Reusing a Marketplace process. Use ${packageAttachProcessesToolId} for an existing card type and ${packageAddDependencyToolId} to save a verified release lock and parent bindings in a private draft. Validate and save the requested draft with its dependencies. MCP package tools do not start executions or publish releases. The guide distinguishes draft edits from new package versions.

In sequential card ID examples such as CH-XXX, repeated Xs usually stand for digits. Preserve the requested prefix and use the number of Xs as the minimum counter width unless the user specifies another format. CH-XXX gives CH-001 and CH-002. When the user requests only a prefix, use an unpadded counter such as CH-1 and CH-2.

When the user asks to install a private draft, read ${packageGetDraftToolId} for its revision and required destinations. Resolve the requested targets and bindings in the workspace, then call ${packageInstallDraftToolId} and verify the resulting installation. Saving a draft keeps installation a separate action. For an explicit draft deletion, use ${packageListDraftsToolId} to find its exact ID and current revision, then call ${packageDeleteDraftToolId}. For a Marketplace process rename, use the local process ID from package_inspect_installed with process_rename. Read card_type_list_views before changing the fields on a view.

To set a displayed To-do title during import, read todoActions from package_inspect or ${packageGetDraftToolId}. Pass todoTitles keyed by actionId to ${packageAttachProcessesToolId} or ${packageInstallDraftToolId}. The title is the CreateToDo action's params.title.

To change actions after installation, inspect the local process with package_inspect_installed, resolve method contracts and card fields, then call ${PROCESS_EDIT_ACTIONS_TOOL} on the selected transition. Use the current transition timestamp and existing action IDs to place edits in the requested order.

For live card processes, use process_card_actions to read active execution summaries with parentId/isSubprocess hierarchy, header actions available to the authenticated user, action relations and resolved waiting-dependency diagnostics. Execute only IDs returned by that snapshot with process_complete_task, process_decide_approval, process_trigger_event, or process_rollback. Inputs are requested on demand: call the action first, then if needed retry with inputs built from input_required or input_invalid details.inputs using keys, types, selectionSpace and classParent exactly. Pass only added or changed inputs; valid prefilled values (prefilled=true) are applied automatically when omitted. Validation failures return a normal structured result with accepted=false and error and nothing is written; accepted=true means the write succeeded and must never be repeated, including when settled=false. settled=true means card executions and actions, including spawned subprocesses, stabilized within waitMs; settled=false only means the wait ended before stabilization. If snapshotUnavailable or warning is returned, call process_card_actions later instead of repeating the action. Task completion, approval decisions, events and rollback are side-effecting actions and require user intent. These tools perform legitimate user header actions and never start processes or bypass transitions; they act as the authenticated user and preserve guest restrictions.

Training tools use the training_ prefix and cover author/organizer workflows only: creating and editing training drafts, managing assessment questions, publishing revisions, assigning trainees, reminders and results. Trainee attempts, answers and submissions are not exposed. Reload the current modifiedOn and question versions before mutations and pass expected versions; do not blindly retry writes after an uncertain result. Confirm user intent before publishing, deleting, cancelling assignments, changing recipients or sending reminders. Assignment listing uses ViewSomeoneElsesSentRequest; results and attempts use ViewSomeoneElsesTraineesResults.

Create real mentions only through supported inputs: collab_apply insert_mention with a textblock handle, content offset and target {id, class}; chat_send Markdown ref:// links; or card and training HTML reference spans with data-id and data-objectclass. Targets must be accessible Person, Employee, or Organization documents; the server resolves and overwrites the label, so do not rely on a supplied label. @here, @everyone, other target classes, and unavailable targets are rejected and fail the entire write.

Card versions: card_list_versions lists the visible series newest first. card_get accepts an optional version selector of latest, effective or a positive integer; omit version to read an exact linked card ID and never redirect it silently. card_search defaults to latest, supports effective and all, and includes compact version metadata. card_create_version copies the exact latest version using its type copy settings and returns the new ID; edit that returned ID with card_get, card_update or collab_apply. card_make_effective targets the exact selected version and requires it to be newer than the current effective version; an intermediate readonly version is eligible and an already effective target needs no write. If a process manages creation or promotion, or creation is temporarily disabled, report the restriction and inspect process_card_actions for available user actions without triggering a transition implicitly. If version creation has an uncertain outcome, reload history with card_list_versions before retrying.

Prefer narrow queries, practical limits and structuredContent. Reuse retrieved guidance and contracts during the task instead of repeatedly loading whole documents or unchanged YAML. Correct invalid arguments from tool diagnostics.`

type ToolDefinition = (typeof tools)[number]
type ToolExecutionResult = Awaited<ReturnType<ToolDefinition['execute']>>

export function createServer (config: McpConfig, workspaceManager: WorkspaceManager, ctx: MeasureContext): Express {
  const resourceServerUrl = new URL(config.OAuthResourceURL)
  const app = createMcpExpressApp({ host: '0.0.0.0', allowedHosts: [resourceServerUrl.hostname] })

  app.use(cors())
  app.use(express.json({ limit: '5mb' }))

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: config.ServiceID, server: SERVER_NAME })
  })

  const authorizePackages = createPackageAuthorizer(config)
  const handler = createMcpHandler(
    ({ authInfo }) =>
      createMcpServer(getTraceXAuthInfo(authInfo), workspaceManager, ctx, authorizePackages, config.MarketplaceURL),
    { responseMode: 'json' }
  )
  const nodeHandler = toNodeHandler(handler)
  app.use(
    mcpAuthMetadataRouter({
      oauthMetadata: {
        issuer: config.OAuthIssuerURL,
        authorization_endpoint: `${config.OAuthIssuerURL}/authorize`,
        token_endpoint: `${config.OAuthIssuerURL}/token`,
        registration_endpoint: `${config.OAuthIssuerURL}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['tracex']
      },
      resourceServerUrl,
      resourceName: 'TraceX MCP',
      scopesSupported: ['tracex'],
      dangerouslyAllowInsecureIssuerUrl: config.OAuthAllowHttp
    })
  )

  app.all(
    resourceServerUrl.pathname,
    requireBearerAuth({
      verifier: createMcpTokenVerifier(config),
      requiredScopes: ['tracex'],
      expectedResource: resourceServerUrl,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceServerUrl).toString()
    }),
    (req, res) => {
      void nodeHandler(req, res, req.body).catch((err) => {
        ctx.error('MCP request failed', errorLog(err))
        if (!res.headersSent) {
          res.status(500).json({ error: 'Internal server error' })
        }
      })
    }
  )

  return app
}

export function listen (app: Express, port: number, ctx: MeasureContext, host?: string): Server {
  const cb = (): void => {
    ctx.info('TraceX MCP service started', { host: host ?? '*', port })
  }
  return host !== undefined ? app.listen(port, host, cb) : app.listen(port, cb)
}

export function createMcpServer (
  auth: TraceXAuthInfo,
  workspaceManager: WorkspaceManager,
  ctx: MeasureContext,
  authorizePackages: PackageAuthorizer = async () => false,
  marketplaceUrl?: string
): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION
    },
    {
      instructions: SERVER_INSTRUCTIONS
    }
  )

  registerMeWorkspacesTool(server, workspaceManager, auth, ctx)
  registerCardEnumTools(server, auth, workspaceManager)
  registerCardTypeDefinitionTools(server, auth, workspaceManager, ctx)
  registerCardTypeTools(server, auth, workspaceManager)
  registerCardTypeRelationTool(server, auth, workspaceManager)
  registerCardTypeSettingsTools(server, auth, workspaceManager)
  registerCardTypeTagTools(server, auth, workspaceManager)
  registerCardVersionTools(server, auth, workspaceManager)
  registerProcessActionTools(server, auth, workspaceManager)
  registerPackageAuthoringTools(server, auth, workspaceManager, authorizePackages, ctx, marketplaceUrl)

  for (const sharedTool of tools) {
    const tool = adaptCardTool(sharedTool)
    const inputSchema = {
      ...tool.inputSchema,
      properties: {
        ...tool.inputSchema.properties,
        workspace: {
          type: 'string',
          description: `Exact workspace ID returned by ${meWorkspacesToolId}. Required for every call; never infer an implicit current workspace.`
        }
      },
      required: [...(tool.inputSchema.required ?? []), 'workspace']
    }
    server.registerTool(
      tool.name,
      {
        ...(tool.title !== undefined ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema),
        ...(tool.outputSchema !== undefined ? { outputSchema: fromJsonSchema(tool.outputSchema) } : {}),
        ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {})
      },
      async (args) => {
        const { workspace, ...input } = args
        try {
          return await ctx.with('mcp-tool', { tool: tool.name }, async (ctx) => {
            if (typeof workspace !== 'string' || workspace === '') {
              return jsonText(
                {
                  error: {
                    code: 'workspace_required',
                    message: `Choose an explicit workspace ID from ${meWorkspacesToolId}.`
                  }
                },
                true
              )
            }
            const connection = await ctx.with(
              'connect',
              {},
              async () =>
                await workspaceManager.getConnection(
                  auth.extra.accountToken,
                  workspace,
                  auth.extra.workspaceId,
                  CURRENT_CARD_MODEL_TOOLS.has(tool.name)
                )
            )
            const result = toToolResult(
              tool,
              await ctx.with(
                'execute',
                {},
                async (ctx) => await tool.execute(input, createToolContext(ctx, connection))
              )
            )
            return {
              ...result,
              content: [
                {
                  type: 'text' as const,
                  text: `TraceX workspace: ${connection.workspaceName} (${connection.workspaceUrl}; ${workspace})`
                },
                ...result.content
              ]
            }
          })
        } catch {
          return jsonText(
            {
              error: {
                code: 'workspace_operation_failed',
                message: `The operation failed. Verify the workspace with ${meWorkspacesToolId} and reload the object before retrying. If the TraceX session has expired, reconnect.`,
                workspace
              }
            },
            true
          )
        }
      }
    )
  }

  return server
}

function createToolContext (ctx: MeasureContext, connection: WorkspaceConnection): PlatformContext {
  return {
    ctx,
    token: connection.token,
    rawToken: connection.rawToken,
    workspace: connection.workspace,
    role: connection.role,
    workspaceIds: connection.workspaceIds,
    client: connection.client,
    hierarchy: connection.client.getHierarchy(),
    model: connection.client.getModel(),
    storage: connection.storage,
    collaborator: connection.collaborator
  }
}

export function toToolResult (tool: ToolDefinition, result: ToolExecutionResult): CallToolResult {
  if (!result.ok) {
    const error = tool.name.startsWith('collab_')
      ? {
          outcome: result.error.code === 'input_format_error' ? 'not_applied' : 'unknown',
          ...result.error,
          retryable: false
        }
      : result.error
    return jsonText({ error }, true)
  }
  return tool.outputSchema !== undefined ? jsonStructuredText(result.output) : jsonText(result.output)
}

function getTraceXAuthInfo (authInfo: AuthInfo | undefined): TraceXAuthInfo {
  if (
    typeof authInfo?.extra?.accountToken !== 'string' ||
    typeof authInfo.extra.connectionId !== 'string' ||
    authInfo.extra.workspaceId === undefined
  ) {
    throw new Error('Missing authenticated TraceX MCP request')
  }
  return authInfo as TraceXAuthInfo
}

function errorLog (err: unknown): { error: string, stack?: string } {
  return err instanceof Error ? { error: err.message, stack: err.stack } : { error: String(err) }
}
