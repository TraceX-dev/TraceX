/* eslint-disable @typescript-eslint/unbound-method */
//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { getClient, isWorkspaceLoginInfo } from '@hcengineering/account-client'
import client from '@hcengineering/client'
import core, {
  AccountRole,
  AccountUuid,
  Blob,
  Class,
  Client,
  Doc,
  DocumentQuery,
  generateId,
  Hierarchy,
  MeasureContext,
  ModelDb,
  type PersonId,
  Ref,
  Space,
  systemAccountUuid,
  Tx,
  TxOperations,
  WorkspaceIds,
  type AuditEventName,
  type WorkspaceUuid
} from '@hcengineering/core'
import drive, { createFile, Drive } from '@hcengineering/drive'
import exportPlugin, {
  type TransformConfig,
  type RelationDefinition,
  type DocumentExportOptions
} from '@hcengineering/export'
import { documentExportDisposition, parseDocumentExportOptions } from './document-content'
import {
  ContextNameMiddleware,
  DBAdapterInitMiddleware,
  DBAdapterMiddleware,
  DomainFindMiddleware,
  DomainTxMiddleware,
  LowLevelMiddleware,
  ModelMiddleware
} from '@hcengineering/middleware'
import notification from '@hcengineering/notification'
import { setMetadata } from '@hcengineering/platform'
import { createClient, getAccountClient, getTransactorEndpoint } from '@hcengineering/server-client'
import {
  createDummyStorageAdapter,
  ApiError,
  accountLookupError,
  auditActorFromToken,
  createErrorHandler,
  createPipeline,
  notifyAfterCompletion,
  withAuditedResponse,
  type AuditScope,
  type MiddlewareCreator,
  type Pipeline,
  type PipelineContext,
  StorageAdapter,
  StorageConfiguration
} from '@hcengineering/server-core'
import { getConfig } from '@hcengineering/server-pipeline'
import { buildStorageFromConfig } from '@hcengineering/server-storage'
import { decodeToken, generateToken } from '@hcengineering/server-token'
import archiver from 'archiver'
import { sendExportCompletionNotification } from './notifications'
import cors from 'cors'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import { createReadStream, createWriteStream } from 'fs'
import fs from 'fs/promises'
import { IncomingHttpHeaders, type Server } from 'http'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { v4 as uuid } from 'uuid'
import WebSocket from 'ws'
import envConfig from './config'
import { ExportFormat, WorkspaceExporter, sanitizeSpaceFileName } from './exporter'
import { loadCollabJson } from '@hcengineering/collaboration'
import {
  collectImageRefs,
  conformToSchema,
  docxToMarkup,
  type DocxImportWarning,
  markupToDocx,
  markupToMd,
  mdToMarkup,
  normalizeMarkup
} from '@hcengineering/doc-convert'
import { markupToJSON, type MarkupNode } from '@hcengineering/text'
import { assertFitsEditorSchema, parseNumberedHeadingLevels } from './document-import'
import { CrossWorkspaceExporter, type ExistingDocumentsMode, type ExportOptions, type ExportResult } from './workspace'
import { withWorkspaceExportLock } from './workspace/export-lock'
import { createProductVersionHandler } from './handlers/product-version-handler'

const extractCookieToken = (cookie?: string): string | null => {
  if (cookie === undefined || cookie === null) {
    return null
  }

  const cookies = cookie.split(';')
  const tokenCookie = cookies.find((cookie) => cookie.toLocaleLowerCase().includes('token'))
  if (tokenCookie === undefined) {
    return null
  }

  const encodedToken = tokenCookie.split('=')[1]
  if (encodedToken === undefined) {
    return null
  }

  return encodedToken
}

const extractAuthorizationToken = (authorization?: string): string | null => {
  if (authorization === undefined || authorization === null) {
    return null
  }
  const encodedToken = authorization.split(' ')[1]

  if (encodedToken === undefined) {
    return null
  }

  return encodedToken
}

const extractQueryToken = (queryParams: any): string | null => {
  if (queryParams == null) {
    return null
  }

  const encodedToken = queryParams.token

  if (encodedToken == null) {
    return null
  }

  return encodedToken
}

interface RelationPayloadEntry {
  sourceClass?: Ref<Class<Doc>>
  field?: string
  class?: Ref<Class<Doc>>
  direction?: 'forward' | 'inverse'
}

type RelationPayload = RelationPayloadEntry[] | Record<string, RelationPayloadEntry | Ref<Class<Doc>>>

const isRelationPayloadEntry = (value: unknown): value is RelationPayloadEntry =>
  value != null && typeof value === 'object'

const normalizeRelations = (input: unknown): RelationDefinition[] | undefined => {
  if (input == null) {
    return undefined
  }

  const result: RelationDefinition[] = []

  if (Array.isArray(input)) {
    for (const item of input as RelationPayloadEntry[]) {
      if (!isRelationPayloadEntry(item)) {
        continue
      }

      if (item.class === undefined || typeof item.field !== 'string') {
        continue
      }

      result.push({
        ...(item.sourceClass !== undefined ? { sourceClass: item.sourceClass } : {}),
        field: item.field,
        class: item.class,
        direction: item.direction ?? 'forward'
      })
    }

    return result.length > 0 ? result : undefined
  }

  if (typeof input === 'object') {
    const entries = Object.entries(input as RelationPayload)
    for (const [key, value] of entries) {
      if (!isRelationPayloadEntry(value) && typeof value !== 'string') {
        continue
      }

      if (typeof value === 'string') {
        result.push({ field: key, class: value, direction: 'forward' })
        continue
      }

      if (!isRelationPayloadEntry(value) || value.class === undefined) {
        continue
      }

      const field = typeof value.field === 'string' ? value.field : key
      result.push({
        ...(value.sourceClass !== undefined ? { sourceClass: value.sourceClass } : {}),
        field,
        class: value.class,
        direction: value.direction ?? 'forward'
      })
    }

    return result.length > 0 ? result : undefined
  }

  return undefined
}

const retrieveToken = (headers: IncomingHttpHeaders, queryParams: any): string => {
  try {
    const token =
      extractAuthorizationToken(headers.authorization) ??
      extractQueryToken(queryParams) ??
      extractCookieToken(headers.cookie)

    if (token === null) {
      throw new ApiError(401)
    }

    return token
  } catch {
    throw new ApiError(401)
  }
}

type AsyncRequestHandler = (
  req: Request,
  res: Response,
  wsIds: WorkspaceIds,
  token: string,
  socialId: PersonId,
  next: NextFunction
) => Promise<void>

const handleRequest = async (
  fn: AsyncRequestHandler,
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const token = retrieveToken(req.headers, req.query)
    const wsLoginInfo = await getAccountClient(token).getLoginInfoByToken()
    if (!isWorkspaceLoginInfo(wsLoginInfo)) {
      throw new ApiError(401, "Couldn't find workspace with the provided token")
    }
    if (wsLoginInfo.socialId === undefined) {
      throw new ApiError(401, 'Social ID is missing')
    }
    const wsIds = {
      uuid: wsLoginInfo.workspace,
      dataId: wsLoginInfo.workspaceDataId,
      url: wsLoginInfo.workspaceUrl
    }
    await fn(req, res, wsIds, token, wsLoginInfo.socialId, next)
  } catch (err: unknown) {
    next(err)
  }
}

const wrapRequest = (fn: AsyncRequestHandler) => (req: Request, res: Response, next: NextFunction) => {
  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  handleRequest(fn, req, res, next)
}

type AuditedRequestHandler = (
  req: Request,
  res: Response,
  wsIds: WorkspaceIds,
  token: string,
  socialId: PersonId,
  audit: AuditScope
) => Promise<void>

/** Register a route whose outcome is audited in one place (see `withAuditedResponse`). */
export const auditedRequest = (
  ctx: MeasureContext,
  event: AuditEventName,
  fallbackMessage: string,
  fn: AuditedRequestHandler
): ((req: Request, res: Response, next: NextFunction) => void) =>
  wrapRequest(async (req, res, wsIds, token, socialId) => {
    const auditEvent = { event, ...auditActorFromToken(token), workspaceUuid: wsIds.uuid }
    await withAuditedResponse(ctx, auditEvent, res, async (audit) => {
      try {
        await fn(req, res, wsIds, token, socialId, audit)
      } catch (err: unknown) {
        if (err instanceof ApiError) throw err
        throw new ApiError(500, fallbackMessage, { cause: err })
      }
    })
  })

export function hasQueryFilter (query: DocumentQuery<Doc> | undefined | null): boolean {
  return query != null && typeof query === 'object' && Object.keys(query).length > 0
}

// Only formats actually supported by WorkspaceExporter
const supportedExportFormats: readonly ExportFormat[] = [ExportFormat.JSON, ExportFormat.CSV]

function parseExportFormat (rawFormat: unknown): ExportFormat {
  if (typeof rawFormat !== 'string' || !supportedExportFormats.includes(rawFormat as ExportFormat)) {
    throw new ApiError(400, `Invalid format. Supported formats: ${supportedExportFormats.join(', ')}`)
  }
  return rawFormat as ExportFormat
}

function toSafeFormatFileToken (format: ExportFormat): 'json' | 'csv' {
  switch (format) {
    case ExportFormat.JSON:
      return 'json'
    case ExportFormat.CSV:
      return 'csv'
    default:
      throw new ApiError(400, `Invalid format. Supported formats: ${supportedExportFormats.join(', ')}`)
  }
}

export function createServer (
  storageConfig: StorageConfiguration,
  dbUrl: string,
  model: Tx[],
  measureCtx: MeasureContext
): { app: Express, close: () => void } {
  const storageAdapter = buildStorageFromConfig(storageConfig)

  const app = express()
  app.disable('x-powered-by')
  app.use(cors({ exposedHeaders: 'Content-Disposition' }))
  app.use(express.json())

  const audited = (
    event: AuditEventName,
    fallbackMessage: string,
    fn: AuditedRequestHandler
  ): ((req: Request, res: Response, next: NextFunction) => void) =>
    auditedRequest(measureCtx, event, fallbackMessage, fn)

  app.post(
    '/exportAsync',
    audited('workspace.data.export', 'Failed to start export', async (req, res, wsIds, token, socialId, audit) => {
      const format = parseExportFormat(req.query.format)

      const {
        _class,
        query,
        attributesOnly
      }: {
        _class: Ref<Class<Doc<Space>>>
        query?: DocumentQuery<Doc>
        attributesOnly: boolean
      } = req.body

      if (_class == null) {
        throw new ApiError(400, 'Missing required parameters')
      }
      audit.set({
        mode: 'async',
        operationId: uuid(),
        format,
        objectClass: _class,
        attributesOnly: Boolean(attributesOnly),
        hasQuery: hasQueryFilter(query)
      })

      const decodedToken = decodeToken(token)
      if (decodedToken.extra?.readonly !== undefined) {
        throw new ApiError(403, 'Forbidden', { reason: 'readonly_token' })
      }
      const isAdmin: boolean = decodedToken.extra?.admin === 'true'

      const accountClient = getClient(envConfig.AccountsUrl, token)

      let info: Awaited<ReturnType<typeof accountClient.getLoginWithWorkspaceInfo>>
      try {
        info = await accountClient.getLoginWithWorkspaceInfo()
      } catch (err: any) {
        throw accountLookupError(err)
      }
      const winfo = info.workspaces[decodedToken.workspace]
      if (!isAdmin) {
        if (winfo === undefined) {
          throw new ApiError(401, 'Invalid workspace', { reason: 'not_workspace_member' })
        }
        if (winfo.role !== AccountRole.Owner) {
          throw new ApiError(403, 'Not an owner of workspace', { reason: 'not_workspace_owner' })
        }
      }

      const sysToken = generateToken(systemAccountUuid, decodedToken.workspace, {
        service: 'export'
      })

      const platformClient = await createPlatformClient(sysToken)
      const account = decodedToken.account

      const txOperations = new TxOperations(platformClient, socialId)

      res.status(200).send({ message: 'Export started' })

      const job = (async () => {
        const exportDir = await fs.mkdtemp(join(tmpdir(), 'export-'))
        try {
          const exporter = new WorkspaceExporter(measureCtx, txOperations, storageAdapter, wsIds)

          await exporter.export(_class, exportDir, { format, attributesOnly, query })

          const hierarchy = platformClient.getHierarchy()
          const className = hierarchy.getClass(_class).label

          const archiveDir = await fs.mkdtemp(join(tmpdir(), 'export-archive-'))
          const archiveName = `export-${wsIds.uuid}-${className}-${format}-${Date.now()}.zip`
          const archivePath = join(archiveDir, archiveName)
          audit.set({ fileName: archiveName })

          await saveToArchive(exportDir, archivePath)
          const exportDrive = await saveToDrive(measureCtx, txOperations, storageAdapter, wsIds, archivePath, account)

          // The archive is already in Drive: a notification failure does not fail the export.
          await notifyAfterCompletion(measureCtx, 'Failed to send export success notification', async () => {
            await sendSuccessNotification(txOperations, account, exportDrive, archiveName)
          })
        } catch (err: any) {
          measureCtx.error('Export failed:', err)
          try {
            // Attach the failure notification to the export drive, otherwise
            // the user is never notified that the export has failed
            const exportDrive = await ensureExportDrive(txOperations, account)
            await sendFailureNotification(
              txOperations,
              account,
              err.message ?? 'Unknown error when exporting',
              drive.class.Drive,
              exportDrive,
              core.space.Space
            )
          } catch (notifyErr: any) {
            measureCtx.error('Failed to send export failure notification:', notifyErr)
          }
          throw err
        } finally {
          await fs.rm(exportDir, { recursive: true, force: true })
        }
      })()
      // The export outcome is known only when the background job settles.
      audit.defer(job)
    })
  )

  app.post(
    '/exportSync',
    audited('workspace.data.export', 'Export failed', async (req, res, wsIds, token, socialId, audit) => {
      const format = parseExportFormat(req.query.format)
      const {
        _class,
        query,
        attributesOnly,
        config
      }: {
        _class: Ref<Class<Doc<Space>>>
        query?: DocumentQuery<Doc>
        attributesOnly?: boolean
        config?: TransformConfig
      } = req.body

      if (_class == null) {
        throw new ApiError(400, 'Missing required parameters')
      }
      audit.set({
        mode: 'sync',
        format,
        objectClass: _class,
        attributesOnly: attributesOnly === true,
        hasQuery: hasQueryFilter(query)
      })

      const platformClient = await createPlatformClient(token)
      const txOperations = new TxOperations(platformClient, socialId)

      const exportDir = await fs.mkdtemp(join(tmpdir(), 'export-'))
      let archiveDir: string | undefined
      try {
        const exporter = new WorkspaceExporter(measureCtx, txOperations, storageAdapter, wsIds, config)
        await exporter.export(_class, exportDir, { format, attributesOnly: attributesOnly ?? false, query })

        const files = await fs.readdir(exportDir)
        if (files.length === 0) {
          throw new ApiError(400, 'No data to export', { reason: 'no_data' })
        }

        let exportedFile: string
        if (files.length === 1) {
          // Single space exported: return its file directly.
          exportedFile = join(exportDir, files[0])
        } else {
          // Pack all spaces into a single archive so the sync endpoint can still return exactly one downloadable file.
          archiveDir = await fs.mkdtemp(join(tmpdir(), 'export-archive-'))
          const safeFormatToken = toSafeFormatFileToken(format)
          const archiveName = `export-${wsIds.uuid}-${safeFormatToken}-${Date.now()}.zip`
          exportedFile = join(archiveDir, archiveName)
          await saveToArchive(exportDir, exportedFile)
        }

        audit.set({ fileName: basename(exportedFile) })
        await new Promise<void>((resolve, reject) => {
          res.download(exportedFile, basename(exportedFile), (err) => {
            if (err != null && !res.headersSent) {
              reject(err)
            } else {
              resolve()
            }
          })
        })
      } catch (err: any) {
        measureCtx.error('Export failed:', err)
        throw err
      } finally {
        void fs.rm(exportDir, { recursive: true, force: true })
        if (archiveDir !== undefined) {
          void fs.rm(archiveDir, { recursive: true, force: true })
        }
      }
    })
  )

  const supportedDocumentFormats = ['docx', 'md']

  const renderDocumentExport = async (
    format: string,
    markup: string,
    images: Map<string, Uint8Array>,
    options: DocumentExportOptions
  ): Promise<{ buffer: Buffer, contentType: string, ext: string }> => {
    switch (format) {
      case 'docx':
        return {
          buffer: await markupToDocx(markup, { images, orientation: options.orientation }),
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ext: 'docx'
        }
      case 'md':
        return {
          buffer: Buffer.from(markupToMd(markup), 'utf-8'),
          contentType: 'text/markdown; charset=utf-8',
          ext: 'md'
        }
      default:
        throw new ApiError(
          400,
          `Unsupported export format: ${format}. Supported: ${supportedDocumentFormats.join(', ')}`
        )
    }
  }

  const exportDocumentHandler: AuditedRequestHandler = async (req, res, wsIds, token, socialId, audit) => {
    const params: Record<string, unknown> = { ...req.query, ...(req.body ?? {}) }
    const _class = params._class as Ref<Class<Doc>> | undefined
    const _id = params._id as Ref<Doc> | undefined
    const format = ((params.format as string | undefined) ?? 'docx').toLowerCase()

    if (_class == null || _id == null) {
      throw new ApiError(400, 'Missing required parameters: _class, _id')
    }
    if (!supportedDocumentFormats.includes(format)) {
      throw new ApiError(400, `Unsupported export format: ${format}. Supported: ${supportedDocumentFormats.join(', ')}`)
    }
    const options = parseDocumentExportOptions(params)
    audit.set({ targetType: 'document', targetId: String(_id), objectClass: _class, format })

    const platformClient = await createPlatformClient(token)
    const txOperations = new TxOperations(platformClient, socialId)

    const doc = await txOperations.findOne(_class, { _id })
    if (doc === undefined) {
      throw new ApiError(404, 'Document not found')
    }

    const title = options.title || (doc as Doc & { title?: string }).title?.trim()
    const fileTitle = title ? sanitizeSpaceFileName(title, '') : ''
    if (fileTitle === '') throw new ApiError(400, 'Document title is required for export')

    // Content is stored as a JSON collab blob (Markup string); read it via the
    // collaboration helper rather than a raw storage read so the format is handled.
    const emptyMarkup = '{"type":"doc","content":[]}'
    const contentRef = (doc as unknown as { content?: Ref<Blob> | null }).content
    const markup =
      contentRef != null
        ? ((await loadCollabJson(measureCtx, storageAdapter, wsIds, contentRef)) ?? emptyMarkup)
        : emptyMarkup

    // Resolve image blobs referenced by the content so they can be embedded (docx only;
    // Markdown keeps images as links).
    const images = new Map<string, Uint8Array>()
    if (format === 'docx') {
      for (const ref of collectImageRefs(markup)) {
        try {
          const stat = await storageAdapter.stat(measureCtx, wsIds, ref)
          if (stat === undefined) {
            continue
          }
          const raw = await storageAdapter.read(measureCtx, wsIds, ref)
          images.set(ref, Buffer.concat(raw))
        } catch (err) {
          measureCtx.warn('failed to read image blob for export', { ref })
        }
      }
    }

    const rendered = await renderDocumentExport(format, markup, images, options)
    const fileName = `${fileTitle}.${rendered.ext}`

    // Explicit Content-Length: without it the response is chunked and some local setups
    // never see the terminating chunk, so downloads hang until a manual retry.
    res.setHeader('Content-Type', rendered.contentType)
    res.setHeader('Content-Disposition', documentExportDisposition(fileName))
    res.setHeader('Content-Length', rendered.buffer.length)
    res.end(rendered.buffer)
  }

  // Auth via Authorization header; body carries { _class, _id, format? }.
  app.post('/document-export', audited('document.export', 'Failed to export document', exportDocumentHandler))

  const supportedImportFormats = ['docx', 'md']

  const renderDocumentImport = async (
    format: string,
    buffer: Buffer,
    numberedHeadingLevels: number
  ): Promise<{ markup: MarkupNode, warnings: DocxImportWarning[] }> => {
    switch (format) {
      case 'docx': {
        const { markup, warnings } = await docxToMarkup(buffer, { numberedHeadingLevels })
        return { markup, warnings }
      }
      case 'md':
        return { markup: mdToMarkup(buffer.toString('utf-8')), warnings: [] }
      default:
        throw new ApiError(400, `Unsupported import format: ${format}. Supported: ${supportedImportFormats.join(', ')}`)
    }
  }

  app.post(
    '/document-import',
    wrapRequest(async (req, res, wsIds, token, socialId) => {
      const {
        blobId,
        _class,
        _id,
        format: rawFormat,
        numberedHeadingLevels
      }: {
        blobId?: Ref<Blob>
        _class?: Ref<Class<Doc>>
        _id?: Ref<Doc>
        format?: string
        // Heading levels the target document numbers by itself (see `docxToMarkup`).
        numberedHeadingLevels?: unknown
      } = req.body
      const format = (rawFormat ?? 'docx').toLowerCase()

      if (blobId == null || _class == null || _id == null) {
        throw new ApiError(400, 'Missing required parameters: blobId, _class, _id')
      }
      if (!supportedImportFormats.includes(format)) {
        throw new ApiError(400, `Unsupported import format: ${format}. Supported: ${supportedImportFormats.join(', ')}`)
      }

      const platformClient = await createPlatformClient(token)
      const txOperations = new TxOperations(platformClient, socialId)

      const doc = await txOperations.findOne(_class, { _id })
      if (doc === undefined) {
        throw new ApiError(404, 'Document not found')
      }

      // Convert the uploaded file into candidate markup.
      const stat = await storageAdapter.stat(measureCtx, wsIds, blobId)
      if (stat === undefined) {
        throw new ApiError(404, `File ${blobId} not found`)
      }
      const raw = await storageAdapter.read(measureCtx, wsIds, blobId)
      const imported = await renderDocumentImport(
        format,
        Buffer.concat(raw),
        parseNumberedHeadingLevels(numberedHeadingLevels)
      )
      const candidate = conformToSchema(normalizeMarkup(imported.markup))

      // The uploaded file is a transient upload; drop it now that it's converted.
      try {
        await storageAdapter.remove(measureCtx, wsIds, [blobId])
      } catch (err) {
        measureCtx.warn('failed to remove temporary import blob', { blobId: String(blobId) })
      }
      // Validate after the temporary blob is dropped, so a rejected import leaves nothing behind.
      assertFitsEditorSchema(measureCtx, candidate)

      // Current content of the target document (for the "before" side of the diff).
      const emptyMarkup = '{"type":"doc","content":[]}'
      const contentRef = (doc as unknown as { content?: Ref<Blob> | null }).content
      const currentMarkup =
        contentRef != null
          ? ((await loadCollabJson(measureCtx, storageAdapter, wsIds, contentRef)) ?? emptyMarkup)
          : emptyMarkup

      const current: MarkupNode = conformToSchema(normalizeMarkup(markupToJSON(currentMarkup)))
      res.contentType('application/json')
      // Warnings list what the conversion left out, so the user sees it before applying the import.
      res.send({ current, candidate, warnings: imported.warnings })
    })
  )

  app.post(
    '/export-to-workspace',
    audited(
      'workspace.data.transfer',
      'Export to workspace request failed',
      async (req, res, wsIds, token, socialId, audit) => {
        const {
          targetWorkspace,
          _class,
          query,
          conflictStrategy,
          includeAttachments,
          relations: rawRelations,
          fieldMappers,
          skipDeletedObsolete,
          exportOnlyEffective,
          includeChildren,
          existingDocuments
        }: {
          targetWorkspace: WorkspaceUuid
          _class: Ref<Class<Doc>>
          query?: DocumentQuery<Doc>
          conflictStrategy?: 'skip' | 'duplicate'
          includeAttachments?: boolean
          relations?: RelationPayload
          objectId?: Ref<Doc>
          objectSpace?: Ref<Space>
          fieldMappers?: Record<string, Record<string, any>>
          skipDeletedObsolete?: boolean
          exportOnlyEffective?: boolean
          includeChildren?: boolean
          existingDocuments?: ExistingDocumentsMode
        } = req.body

        // Validate required parameters
        if (targetWorkspace == null || typeof targetWorkspace !== 'string') {
          measureCtx.warn(`Invalid targetWorkspace parameter: ${String(targetWorkspace)}`)
          throw new ApiError(400, 'Missing or invalid required parameter: targetWorkspace')
        }
        if (_class == null || typeof _class !== 'string') {
          measureCtx.warn(`Invalid _class parameter: ${String(_class)}`)
          throw new ApiError(400, 'Missing or invalid required parameter: _class')
        }
        if (conflictStrategy !== undefined && conflictStrategy !== 'skip' && conflictStrategy !== 'duplicate') {
          measureCtx.warn(`Invalid conflictStrategy: ${String(conflictStrategy)}`)
          throw new ApiError(400, 'Invalid conflictStrategy. Must be "skip" or "duplicate"')
        }
        if (existingDocuments !== undefined && existingDocuments !== 'skip' && existingDocuments !== 'newVersion') {
          measureCtx.warn(`Invalid existingDocuments: ${String(existingDocuments)}`)
          throw new ApiError(400, 'Invalid existingDocuments. Must be "skip" or "newVersion"')
        }
        if (includeAttachments !== undefined && typeof includeAttachments !== 'boolean') {
          measureCtx.warn(`Invalid includeAttachments: ${String(includeAttachments)}`)
          throw new ApiError(400, 'Invalid includeAttachments. Must be boolean')
        }

        audit.set({
          operationId: uuid(),
          direction: 'outgoing',
          sourceWorkspaceUuid: wsIds.uuid,
          targetWorkspaceUuid: targetWorkspace,
          targetType: 'workspace',
          targetId: targetWorkspace,
          objectClass: _class,
          hasQuery: hasQueryFilter(query),
          conflictStrategy: conflictStrategy ?? 'duplicate',
          includeAttachments: includeAttachments ?? true,
          includeChildren: includeChildren ?? false,
          existingDocuments: existingDocuments ?? 'skip'
        })

        const decodedToken = decodeToken(token)
        if (decodedToken.extra?.readonly !== undefined) {
          throw new ApiError(403, 'Forbidden: read-only token', { reason: 'readonly_token' })
        }

        // Get target workspace info
        const accountClient = getClient(envConfig.AccountsUrl, token)
        const targetWsLoginInfo = await accountClient.getLoginWithWorkspaceInfo().catch((err) => {
          throw accountLookupError(err)
        })

        const targetWsInfo = targetWsLoginInfo.workspaces[targetWorkspace]
        if (targetWsInfo === undefined) {
          measureCtx.warn(`Target workspace not found or not accessible: ${targetWorkspace}`)
          throw new ApiError(404, 'Target workspace not found or not accessible', {
            reason: 'target_not_accessible',
            denied: true
          })
        }
        // Membership is verified: the target journal can record this transfer too.
        audit.mirror(targetWorkspace, { direction: 'incoming', targetId: wsIds.uuid })

        // Verify user has write access to target workspace
        const isAdmin: boolean = decodedToken.extra?.admin === 'true'
        if (!isAdmin && targetWsInfo.role !== AccountRole.Owner) {
          measureCtx.warn(
            `User does not have write access to target workspace: ${targetWorkspace}, role: ${targetWsInfo.role}`
          )
          throw new ApiError(403, 'You do not have write access to the target workspace. Owner role required.', {
            reason: 'not_target_owner'
          })
        }

        const targetWsIds: WorkspaceIds = {
          uuid: targetWorkspace,
          dataId: targetWsInfo.dataId,
          url: targetWsInfo.url
        }

        const targetToken = generateToken(decodedToken.account, targetWorkspace, {
          service: 'export'
        })

        // Create clients for both workspaces
        const sourceClient = await createPlatformClient(token)
        const targetClient = await createPlatformClient(targetToken)
        const targetTxOps = new TxOperations(targetClient, socialId)

        try {
          // Create pipeline factory for source workspace using same approach as rating calculator
          const sourcePipelineFactory = async (ctx: MeasureContext, workspace: WorkspaceIds): Promise<Pipeline> => {
            const externalStorage = createDummyStorageAdapter()
            const dbConf = getConfig(ctx, dbUrl, ctx, {
              disableTriggers: true,
              externalStorage
            })

            const middlewares: MiddlewareCreator[] = [
              LowLevelMiddleware.create,
              ContextNameMiddleware.create,
              DomainFindMiddleware.create,
              DomainTxMiddleware.create,
              DBAdapterInitMiddleware.create,
              ModelMiddleware.create(model),
              DBAdapterMiddleware.create(dbConf)
            ]

            const hierarchy = new Hierarchy()
            const modelDb = new ModelDb(hierarchy)

            const context: PipelineContext = {
              workspace,
              branding: null,
              modelDb,
              hierarchy,
              storageAdapter: externalStorage,
              contextVars: {}
            }

            return await createPipeline(ctx, middlewares, context)
          }

          const exporter = new CrossWorkspaceExporter(
            measureCtx,
            sourcePipelineFactory,
            targetTxOps,
            storageAdapter,
            decodedToken.account,
            wsIds,
            targetWsIds
          )

          const relations = normalizeRelations(rawRelations)

          const options: ExportOptions = {
            sourceWorkspace: wsIds,
            targetWorkspace: targetWsIds,
            sourceQuery: query ?? {},
            _class,
            conflictStrategy: conflictStrategy ?? 'duplicate',
            includeAttachments: includeAttachments ?? true,
            relations,
            fieldMappers,
            skipDeletedObsolete: skipDeletedObsolete ?? true,
            exportOnlyEffective: exportOnlyEffective ?? false,
            includeChildren: includeChildren ?? false,
            customHandlers: [createProductVersionHandler()],
            existingDocuments: existingDocuments ?? 'skip'
          }

          const exportResult: ExportResult = await withWorkspaceExportLock(
            dbUrl,
            targetWorkspace,
            async () => await exporter.export(options)
          )
          audit.set({
            exportedCount: exportResult.exportedCount,
            skippedCount: exportResult.skippedCount,
            errorCount: exportResult.errors.length,
            alreadyImportedCount: exportResult.skippedDocuments.length,
            newVersionCount: exportResult.newVersionCount
          })

          const report = {
            exportedCount: exportResult.exportedCount,
            newVersionCount: exportResult.newVersionCount,
            skippedDocuments: exportResult.skippedDocuments
          }

          // Everything selected was already imported: nothing to do, which is not an error.
          if (exportResult.exportedCount === 0 && exportResult.skippedDocuments.length > 0 && exportResult.success) {
            res.status(200).send({ message: 'Nothing to export', ...report })
            return
          }

          if (exportResult.exportedCount === 0) {
            throw new ApiError(400, 'No documents found to export', { reason: 'no_documents' })
          }
          if (!exportResult.success) {
            audit.set({ outcome: 'failed', errorCode: 'partial_failure' })
          }

          if (exportResult.success) {
            // The documents are already in the target workspace: a notification failure does not fail the transfer.
            await notifyAfterCompletion(measureCtx, 'Failed to send export completion notification', async () => {
              await sendExportCompletionNotification(
                measureCtx,
                targetTxOps,
                targetWorkspace,
                targetWsIds,
                exportResult.exportedDocuments,
                wsIds,
                _class
              )
            })
          }

          res.status(200).send({ message: 'Export completed', ...report })
        } catch (err: any) {
          if (err instanceof ApiError) throw err
          measureCtx.error('Export failed:', err)
          throw new ApiError(500, 'Export failed', { cause: err })
        } finally {
          await sourceClient.close()
          await targetClient.close()
        }
      }
    )
  )

  app.use(createErrorHandler(measureCtx))

  return {
    app,
    close: () => {
      void storageAdapter.close()
    }
  }
}

async function createPlatformClient (token: string): Promise<Client> {
  setMetadata(client.metadata.ClientSocketFactory, (url) => {
    return new WebSocket(url, {
      headers: {
        'User-Agent': process.env.SERVICE_ID
      }
    }) as never
  })

  const endpoint = await getTransactorEndpoint(token)
  const connection = await createClient(endpoint, token)

  return connection
}

export function listen (e: Express, port: number, measureCtx: MeasureContext, host?: string): Server {
  const cb = (): void => {
    measureCtx.info(`Export service has been started at ${host ?? '*'}:${port}`)
  }

  return host !== undefined ? e.listen(port, host, cb) : e.listen(port, cb)
}

async function saveToArchive (inputDir: string, outputPath: string): Promise<void> {
  await new Promise((resolve, reject) => {
    const output = createWriteStream(outputPath)
    const archive = archiver('zip', {
      zlib: { level: 9 }
    })

    output.on('close', () => {
      resolve(0)
    })

    archive.on('error', (err: any) => {
      reject(err)
    })

    archive.pipe(output)
    archive.directory(inputDir, false)
    void archive.finalize()
  })
}

async function saveToDrive (
  ctx: MeasureContext,
  client: TxOperations,
  storage: StorageAdapter,
  wsIds: WorkspaceIds,
  archivePath: string,
  account: AccountUuid
): Promise<Ref<Drive>> {
  const exportDrive = await ensureExportDrive(client, account)

  // Stream the archive instead of reading it into memory:
  // fs.readFile fails with ERR_FS_FILE_TOO_LARGE for archives larger than 2 GiB
  const { size } = await fs.stat(archivePath)
  const blobId = uuid() as Ref<Blob>
  await storage.put(ctx, wsIds, blobId, createReadStream(archivePath), 'application/zip', size)

  await createFile(client, exportDrive, drive.ids.Root, {
    title: basename(archivePath),
    file: blobId,
    size,
    type: 'application/zip',
    lastModified: Date.now()
  })
  return exportDrive
}

async function ensureExportDrive (client: TxOperations, account: AccountUuid): Promise<Ref<Drive>> {
  const exportDrive = await client.findOne(drive.class.Drive, {
    name: 'Export'
  })

  if (exportDrive !== undefined) {
    return exportDrive._id
  }

  const driveId = generateId<Drive>()
  await client.createDoc(
    drive.class.Drive,
    core.space.Space,
    {
      name: 'Export',
      description: 'Drive for exported files',
      private: false,
      archived: false,
      members: [account],
      type: drive.spaceType.DefaultDrive,
      autoJoin: true
    },
    driveId
  )

  return driveId
}

async function sendSuccessNotification (
  client: TxOperations,
  account: AccountUuid,
  exportDrive: Ref<Drive>,
  archiveName: string
): Promise<void> {
  const docNotifyContextId = await client.createDoc(notification.class.DocNotifyContext, core.space.Space, {
    objectId: exportDrive,
    objectClass: drive.class.Drive,
    objectSpace: core.space.Space,
    user: account,
    isPinned: false,
    hidden: false
  })

  await client.createDoc(notification.class.CommonInboxNotification, core.space.Space, {
    user: account,
    objectId: exportDrive,
    objectClass: drive.class.Drive,
    icon: exportPlugin.icon.Export,
    message: exportPlugin.string.ExportCompleted,
    props: {
      fileName: archiveName
    },
    isViewed: false,
    archived: false,
    docNotifyContext: docNotifyContextId
  })
}

async function sendFailureNotification (
  client: TxOperations,
  account: AccountUuid,
  error: string,
  objectClass?: Ref<Class<Doc>>,
  objectId?: Ref<Doc>,
  objectSpace?: Ref<Space>
): Promise<void> {
  const _objectSpace = objectSpace ?? core.space.Space

  if (objectId === undefined || objectClass === undefined) {
    return
  }

  const docNotifyContextId = await client.createDoc(notification.class.DocNotifyContext, core.space.Space, {
    objectId,
    objectClass,
    objectSpace: _objectSpace,
    user: account,
    isPinned: false,
    hidden: false
  })

  await client.createDoc(notification.class.CommonInboxNotification, core.space.Space, {
    user: account,
    objectId,
    objectClass,
    icon: exportPlugin.icon.Export,
    message: exportPlugin.string.ExportFailed,
    props: {
      error
    },
    isViewed: false,
    archived: false,
    docNotifyContext: docNotifyContextId
  })
}
