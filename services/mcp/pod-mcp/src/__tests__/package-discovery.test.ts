// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import card from '@hcengineering/card'
import core, {
  AccountRole,
  NoMetricsContext,
  SortingOrder,
  type AccountUuid,
  type ApplyOperations,
  type Hierarchy,
  type ModelDb,
  type Ref,
  type TxOperations,
  type WorkspaceUuid
} from '@hcengineering/core'
import marketplace, {
  createDefinitionPackageRelease,
  parseDefinitionPackageRelease,
  serializeDefinitionPackageRelease,
  withDefinitionPackageDependencies,
  type CatalogPackage,
  type DefinitionPackageInstallation,
  type DefinitionPackageOwner
} from '@hcengineering/marketplace'
import process, { type Process } from '@hcengineering/process'
import type { Token } from '@hcengineering/server-token'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import type { TraceXAuthInfo } from '../auth'
import { registerPackageAuthoringTools } from '../package-authoring'
import type { WorkspaceConnection, WorkspaceManager } from '../workspace'

const author = 'catalog-author' as AccountUuid
const source = `version: 2
kind: process
processes:
  review:
    label: Review
    slots:
      approval:
        kind: process
        class: process.Process
    resultType: number
    states:
      done: {}
`
const entry: CatalogPackage = {
  id: 'acme/review',
  author,
  owner: author,
  visibility: 'private',
  name: 'Review',
  description: 'Reusable review',
  kind: 'process',
  version: '1.0.0',
  authorName: 'Author',
  publishedOn: 1
}

interface ModelDocument {
  _id: string
  _class: string
  [key: string]: unknown
}

function fixture (
  url: string | undefined = 'https://catalog.test/api',
  allowed = true,
  role = AccountRole.Maintainer
): {
  call: (name: string, args?: Record<string, unknown>) => Promise<CallToolResult>
  getConnection: jest.Mock
  findAll: jest.Mock
  findOne: jest.Mock
  apply: jest.Mock
  findAttribute: jest.Mock
  modelDocuments: ModelDocument[]
} {
  const modelDocuments: ModelDocument[] = []
  const findObject: jest.Mock = jest.fn((id: string) => modelDocuments.find((doc) => doc._id === id))
  const findAllSync: jest.Mock = jest.fn((clazz: string, query: Record<string, unknown>) =>
    modelDocuments.filter(
      (doc) => doc._class === clazz && Object.entries(query).every(([key, value]) => doc[key] === value)
    )
  )
  const model: Partial<ModelDb> = { findObject, findAllSync }
  const findAttribute = jest.fn()
  const hierarchy: Partial<Hierarchy> = { findAttribute, isDerived: (actual, expected) => actual === expected }
  const findAll = jest.fn().mockResolvedValue([])
  const findOne = jest.fn().mockResolvedValue(undefined)
  const apply = jest.fn()
  const client: Partial<TxOperations> = {
    getModel: () => model as ModelDb,
    getHierarchy: () => hierarchy as Hierarchy,
    findAll,
    findOne,
    apply
  }
  const token: Token = { account: 'manager' as AccountUuid, workspace: 'workspace' as WorkspaceUuid }
  const connection: Partial<WorkspaceConnection> = { token, client: client as TxOperations, role }
  const getConnection = jest.fn().mockResolvedValue(connection)
  const manager: Partial<WorkspaceManager> = { getConnection }
  const auth: TraceXAuthInfo = {
    token: 'opaque',
    clientId: 'client',
    scopes: ['tracex'],
    resource: new URL('https://tracex.test/mcp'),
    extra: {
      account: token.account,
      accountToken: 'private-account-token',
      connectionId: 'connection',
      workspaceId: 'workspace'
    }
  }
  const register = jest.fn()
  const server: Partial<McpServer> = { registerTool: register }
  registerPackageAuthoringTools(
    server as McpServer,
    auth,
    manager as WorkspaceManager,
    async () => allowed,
    new NoMetricsContext(),
    url
  )
  return {
    getConnection,
    findAll,
    findOne,
    apply,
    findAttribute,
    modelDocuments,
    call: async (name, args = {}): Promise<CallToolResult> => {
      const invokeTool = register.mock.calls.find((call) => call[0] === name)?.[2] as (
        input: Record<string, unknown>
      ) => Promise<CallToolResult>
      return await invokeTool({ workspace: 'workspace', ...args })
    }
  }
}

async function release (version = '1.0.0', packageAuthor = author): Promise<string> {
  return serializeDefinitionPackageRelease(
    await createDefinitionPackageRelease({
      package: { id: entry.id, author: packageAuthor, version },
      source
    })
  )
}

async function installation (): Promise<DefinitionPackageInstallation> {
  return {
    _id: 'installation-a' as Ref<DefinitionPackageInstallation>,
    _class: marketplace.class.DefinitionPackageInstallation,
    space: core.space.Configuration,
    modifiedOn: 1,
    modifiedBy: core.account.System,
    name: 'Installed review',
    package: { id: entry.id, author, version: '1.0.0' },
    release: await release(),
    identities: { review: 'local-review', done: 'old-state' },
    destinations: {
      review: { masterTag: 'card-type' as Process['masterTag'], bindings: { approval: 'local-approval' } }
    }
  }
}

let fetchMock: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>
beforeEach(() => {
  fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network access'))
})
afterEach(() => {
  fetchMock.mockRestore()
})

describe('Marketplace discovery over MCP', () => {
  it.each(['package_search', 'package_releases', 'package_inspect', 'package_installed', 'package_inspect_installed'])(
    'checks authoring access before %s can access any service',
    async (name) => {
      const ws = fixture('https://catalog.test', false)
      expect(JSON.stringify(await ws.call(name))).toContain('package_authoring_forbidden')
      expect(ws.getConnection).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ws.findAll).not.toHaveBeenCalled()
      expect(ws.findOne).not.toHaveBeenCalled()
    }
  )

  it('checks the OAuth workspace restriction before reading the installation-wide catalog', async () => {
    const ws = fixture()
    ws.getConnection.mockRejectedValue(new Error('Workspace not authorized'))
    expect((await ws.call('package_search', { workspace: 'other-workspace' })).isError).toBe(true)
    expect(ws.getConnection).toHaveBeenCalledWith('private-account-token', 'other-workspace', 'workspace')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('searches with the human account token and preserves catalog pagination without writes', async () => {
    const ws = fixture()
    fetchMock.mockResolvedValue(Response.json({ items: [entry], nextOffset: 10 }))
    const result = await ws.call('package_search', { search: 'review', mine: true, limit: 10 })
    expect(result.structuredContent).toMatchObject({ items: [entry], nextOffset: 10 })
    const [url, request] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://catalog.test/api/packages?search=review&mine=true&limit=10')
    expect(new Headers(request?.headers).get('Authorization')).toBe('Bearer private-account-token')
    expect(request?.method).toBeUndefined()
    expect(ws.apply).not.toHaveBeenCalled()
  })

  it('reports MCP attachment capabilities independently of the catalog response', async () => {
    const ws = fixture()
    fetchMock.mockResolvedValue(
      Response.json({
        items: [entry],
        capabilities: {
          installPackages: false,
          attachProcessesToCardTypes: false,
          declareExternalPackageDependencies: false
        }
      })
    )
    const result = await ws.call('package_search', { search: 'review' })
    expect(result.structuredContent).toMatchObject({
      items: [entry],
      capabilities: {
        installPackages: true,
        attachProcessesToCardTypes: true,
        declareExternalPackageDependencies: true
      },
      instructions: expect.stringContaining('package_attach_processes')
    })
    expect(ws.apply).not.toHaveBeenCalled()
  })

  it('lists releases using both the original author and package identity', async () => {
    const ws = fixture()
    fetchMock.mockResolvedValue(Response.json({ items: [], nextOffset: 30 }))
    expect((await ws.call('package_releases', { id: entry.id, author, offset: 0 })).structuredContent).toMatchObject({
      nextOffset: 30
    })
    expect(String(fetchMock.mock.calls[0][0])).toContain('/releases?id=acme%2Freview&author=catalog-author&offset=0')
  })

  it.each([undefined, '0.9.0'])(
    'downloads and verifies the selected version %s and exposes reusable process contracts',
    async (version) => {
      const ws = fixture()
      const selected = version ?? entry.version
      fetchMock.mockResolvedValueOnce(Response.json(entry)).mockResolvedValueOnce(new Response(await release(selected)))
      const result = await ws.call('package_inspect', {
        id: entry.id,
        author,
        ...(version === undefined ? {} : { version })
      })
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toMatchObject({
        package: { id: entry.id, author, version: selected },
        latestVersion: '1.0.0',
        source: expect.stringContaining('processes:'),
        capabilities: { attachProcessesToCardTypes: true, declareExternalPackageDependencies: true },
        instructions: expect.stringContaining('package_add_dependency'),
        processes: [
          expect.objectContaining({
            member: 'review',
            requiredSlots: { approval: expect.objectContaining({ slotKind: 'process' }) },
            externalSlots: { approval: expect.objectContaining({ slotKind: 'process' }) },
            resultType: expect.objectContaining({ _class: core.class.TypeNumber })
          })
        ]
      })
      expect(String(fetchMock.mock.calls[1][0])).toContain(`version=${selected}`)
      expect(ws.apply).not.toHaveBeenCalled()
    }
  )

  it('rejects a valid release downloaded for a different author', async () => {
    const ws = fixture()
    fetchMock
      .mockResolvedValueOnce(Response.json(entry))
      .mockResolvedValueOnce(new Response(await release('1.0.0', 'different-author' as AccountUuid)))
    expect(JSON.stringify(await ws.call('package_inspect', { id: entry.id, author }))).toContain(
      'package_identity_mismatch'
    )
  })

  it('rejects tampered release contents', async () => {
    const ws = fixture()
    fetchMock
      .mockResolvedValueOnce(Response.json(entry))
      .mockResolvedValueOnce(new Response((await release()).replace('label: Review', 'label: Tampered')))
    expect(JSON.stringify(await ws.call('package_inspect', { id: entry.id, author }))).toContain('invalid_definition')
  })

  it('does not expose existence or server details for private or missing packages', async () => {
    const ws = fixture()
    fetchMock.mockResolvedValue(Response.json({ message: 'Sensitive private package name' }, { status: 404 }))
    const result = await ws.call('package_inspect', { id: entry.id, author })
    expect(JSON.stringify(result)).toContain('marketplace_package_not_found')
    expect(JSON.stringify(result)).not.toContain('Sensitive private package name')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports missing catalog configuration while keeping installed discovery available', async () => {
    const ws = fixture('')
    expect(JSON.stringify(await ws.call('package_search'))).toContain('marketplace_not_configured')
    expect((await ws.call('package_installed')).structuredContent).toMatchObject({ items: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Marketplace process attachment over MCP', () => {
  const typeId = 'purchase-type'
  const processBundle = `version: 2
kind: process
processes:
  review:
    label: Review
    slots:
      amount: {type: number}
    start:
      begin:
        to: done
        on: OnExecutionStart
        actions:
          review_task:
            method: CreateToDo
            params: {title: Review request, description: Check all details, user: reviewer}
    states:
      done: {}
  notify:
    label: Notify
    states:
      notified: {}
`

  async function setup (
    options: { role?: AccountRole, allowed?: boolean, removed?: boolean, nested?: boolean } = {}
  ): Promise<
    ReturnType<typeof fixture> & {
      createDoc: jest.Mock
      commit: jest.Mock
      match: jest.Mock
      notMatch: jest.Mock
      args: {
        id: string
        version: string
        author?: AccountUuid
        description?: string
        contentHash: string
        typeId: string
        bindings: Record<string, Record<string, string>>
      }
    }
  > {
    const ws = fixture('https://catalog.test/api', options.allowed, options.role)
    const cardType = { _id: typeId, _class: card.class.MasterTag, removed: options.removed }
    ws.modelDocuments.push(
      cardType,
      { _id: process.trigger.OnExecutionStart, _class: process.class.Trigger, requiredParams: [] },
      { _id: process.method.CreateToDo, _class: process.class.Method, requiredParams: ['title', 'user'] }
    )
    ws.findOne.mockImplementation(async (clazz: string) => (clazz === core.class.Class ? cardType : undefined))
    ws.findAttribute.mockImplementation((owner, key) =>
      owner === typeId && key === 'stored_amount' ? { type: { _class: core.class.TypeNumber } } : undefined
    )
    const child = await createDefinitionPackageRelease({
      package: { id: 'vendor/archive', author: 'vendor', version: '2.0.0' },
      source: 'version: 2\nkind: process\nprocesses:\n  archive:\n    label: Archive\n    states:\n      done: {}\n'
    })
    const packageRelease = await createDefinitionPackageRelease({
      package: { id: entry.id, author, version: entry.version },
      source:
        options.nested === true
          ? withDefinitionPackageDependencies(processBundle, {
              archive: {
                id: child.package.id,
                author: 'vendor' as AccountUuid,
                version: child.package.version,
                contentHash: child.contentHash,
                destinations: { archive: { masterTag: typeId as Process['masterTag'], bindings: {} } }
              }
            })
          : processBundle
    })
    fetchMock.mockImplementation(async (input, request) => {
      const url = new URL(String(input))
      const release = url.searchParams.get('id') === child.package.id ? child : packageRelease
      expect(new Headers(request?.headers).get('Authorization')).toBe('Bearer private-account-token')
      return url.pathname.endsWith('/release')
        ? new Response(serializeDefinitionPackageRelease(release))
        : Response.json(release.package)
    })
    const createDoc = jest.fn().mockResolvedValue(undefined)
    const commit = jest.fn().mockResolvedValue({ result: true })
    const match = jest.fn()
    const notMatch = jest.fn()
    const batch: Partial<ApplyOperations> = { createDoc, commit, match, notMatch }
    ws.apply.mockReturnValue(batch)
    return {
      ...ws,
      createDoc,
      commit,
      match,
      notMatch,
      args: {
        ...packageRelease.package,
        contentHash: packageRelease.contentHash,
        typeId,
        bindings: { review: { amount: 'stored_amount' } }
      }
    }
  }

  it('attaches every process and its locked dependency in one conditional workspace batch', async () => {
    const ws = await setup({ nested: true })
    const result = await ws.call('package_attach_processes', ws.args)
    expect(result.isError).not.toBe(true)
    expect(result.structuredContent).toMatchObject({
      created: true,
      typeId,
      package: { id: entry.id, author, version: entry.version },
      processes: [
        { member: 'review', processId: expect.any(String) },
        { member: 'notify', processId: expect.any(String) }
      ],
      dependencyInstallations: { archive: expect.any(String) }
    })
    expect(ws.getConnection).toHaveBeenCalledWith('private-account-token', 'workspace', 'workspace', true)
    expect(ws.apply).toHaveBeenCalledTimes(1)
    expect(ws.match).toHaveBeenCalledWith(card.class.MasterTag, {
      _id: typeId,
      space: core.space.Model,
      removed: { $ne: true }
    })
    expect(ws.commit).toHaveBeenCalledTimes(1)
    const processes = ws.createDoc.mock.calls.filter(([clazz]) => clazz === process.class.Process)
    const records = ws.createDoc.mock.calls.filter(
      ([clazz]) => clazz === marketplace.class.DefinitionPackageInstallation
    )
    expect(processes).toHaveLength(3)
    expect(records).toHaveLength(2)
    const rootId: string = records[0][3]
    const archiveId: string = records[1][3]
    expect(result.structuredContent).toMatchObject({
      installationId: rootId,
      dependencyInstallations: { archive: archiveId }
    })
    expect(processes[0][2]).toMatchObject({
      masterTag: typeId,
      bindings: { amount: 'stored_amount' },
      definitionPackageInstallation: { id: rootId, member: 'review' }
    })
    expect(records[0][2]).toMatchObject({ dependencies: { archive: archiveId } })
    expect(records[1][2]).toMatchObject({ package: { id: 'vendor/archive', author: 'vendor' } })
  })

  it('sets a local To-do title on import using the inspected release action ID', async () => {
    const ws = await setup()
    const read = await ws.call('package_inspect', { id: ws.args.id, author: ws.args.author, version: ws.args.version })
    expect(read.structuredContent).toMatchObject({
      todoActions: [
        { actionId: 'review_task', transitionId: 'begin', processMember: 'review', title: 'Review request' }
      ]
    })
    const args = { ...ws.args, todoTitles: { review_task: ' Review the purchase request ' } }
    const result = await ws.call('package_attach_processes', args)
    expect(result.structuredContent).toMatchObject({ created: true })
    const records = ws.createDoc.mock.calls.map(([clazz, space, data, id]) => ({
      ...data,
      _class: clazz,
      space,
      _id: id
    }))
    const installed = records.find((doc) => doc._class === marketplace.class.DefinitionPackageInstallation)
    const saved = records.find((doc) => doc._class === process.class.Transition)
    expect(saved).toMatchObject({
      _id: installed.identities.begin,
      actions: [
        {
          _id: installed.identities.review_task,
          params: { title: 'Review the purchase request', description: 'Check all details', user: 'reviewer' }
        }
      ]
    })
    expect(ws.createDoc).not.toHaveBeenCalledWith(
      core.class.Attribute,
      expect.anything(),
      expect.anything(),
      expect.anything()
    )
    const baseline = await parseDefinitionPackageRelease(installed.release)
    expect(baseline.contentHash).toBe(ws.args.contentHash)
    expect(baseline.definition.docs.find((doc) => doc._id === 'begin')).toMatchObject({
      actions: [{ params: { title: 'Review request' } }]
    })

    ws.findAll.mockImplementation(async (clazz: string) => records.filter((doc) => doc._class === clazz))
    expect((await ws.call('package_attach_processes', args)).structuredContent).toMatchObject({
      installationId: installed._id,
      created: false
    })
    const different = { ...args, todoTitles: { review_task: 'A different title' } }
    expect(JSON.stringify(await ws.call('package_attach_processes', different))).toContain('todo_title_conflict')
    expect(ws.commit).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])('checks member availability when reusing a UI installation (%s)', async (available) => {
    const ws = await setup()
    expect((await ws.call('package_attach_processes', ws.args)).isError).not.toBe(true)
    const [, , record] =
      ws.createDoc.mock.calls.find(([clazz]) => clazz === marketplace.class.DefinitionPackageInstallation) ?? []
    const installationId = 'existing-installation'
    const definitions = ws.createDoc.mock.calls
      .filter(([clazz]) => clazz === process.class.Process)
      .map(([, , data, _id]) => ({
        _id,
        definitionPackageInstallation: { ...data.definitionPackageInstallation, id: installationId }
      }))
    ws.findAll.mockImplementation(async (clazz: string) =>
      clazz === marketplace.class.DefinitionPackageInstallation
        ? [{ ...record, _id: installationId }]
        : available
          ? definitions
          : definitions.slice(0, 1)
    )
    ws.apply.mockClear()
    const result = await ws.call('package_attach_processes', ws.args)
    if (available) {
      expect(result.structuredContent).toMatchObject({ installationId, created: false })
    } else {
      expect(JSON.stringify(result)).toContain('package_attachment_conflict')
    }
    expect(ws.apply).not.toHaveBeenCalled()
  })

  it('recovers the winning installation when a concurrent request writes the same attachment', async () => {
    const ws = await setup()
    ws.commit.mockImplementation(async () => {
      const [, , record, id] =
        ws.createDoc.mock.calls.find(([clazz]) => clazz === marketplace.class.DefinitionPackageInstallation) ?? []
      ws.findOne.mockResolvedValueOnce({
        ...record,
        _id: id,
        identities: { review: 'winner-review', notify: 'winner-notify' }
      })
      return { result: false }
    })
    const result = await ws.call('package_attach_processes', ws.args)
    const [, , , id] =
      ws.createDoc.mock.calls.find(([clazz]) => clazz === marketplace.class.DefinitionPackageInstallation) ?? []
    expect(result.structuredContent).toMatchObject({
      installationId: id,
      created: false,
      processes: [
        { member: 'review', processId: 'winner-review' },
        { member: 'notify', processId: 'winner-notify' }
      ]
    })
    expect(ws.notMatch).toHaveBeenCalledWith(marketplace.class.DefinitionPackageInstallation, { _id: id })
  })

  it.each([
    [{ allowed: false }, 'package_authoring_forbidden'],
    [{ role: AccountRole.User }, 'package_attachment_forbidden'],
    [{ removed: true }, 'invalid_card_type_id']
  ])('rejects unauthorized or inactive targets (%j)', async (options, code) => {
    const ws = await setup(options)
    expect(JSON.stringify(await ws.call('package_attach_processes', ws.args))).toContain(code)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ws.apply).not.toHaveBeenCalled()
  })

  it.each([
    [{ bindings: {} }, 'processes.review.slots.amount'],
    [{ bindings: { review: { amount: 'unknown' } } }, 'processes.review.slots.amount'],
    [{ bindings: { review: { unknown: 'stored_amount' } } }, 'Unknown external slot'],
    [{ bindings: { unknown: {} } }, 'Unknown process member'],
    [{ todoTitles: { begin: 'A transition is not an action' } }, 'todoTitles.begin'],
    [{ todoTitles: { review_task: '   ' } }, 'nonempty To-do title'],
    [{ contentHash: `sha256:${'0'.repeat(64)}` }, 'package_content_conflict']
  ])('rejects invalid attachment arguments (%j) before writes', async (input, message) => {
    const ws = await setup()
    expect(JSON.stringify(await ws.call('package_attach_processes', { ...ws.args, ...input }))).toContain(message)
    expect(ws.apply).not.toHaveBeenCalled()
  })
})

describe('installed package reuse', () => {
  it('keeps repeated installations separate and uses bounded cursor pagination', async () => {
    const ws = fixture()
    const first = await installation()
    const second: DefinitionPackageInstallation = {
      ...first,
      _id: 'installation-b' as Ref<DefinitionPackageInstallation>
    }
    ws.findAll.mockResolvedValue([first, second])
    expect((await ws.call('package_installed', { id: entry.id, author, limit: 1 })).structuredContent).toMatchObject({
      items: [{ installationId: first._id, package: first.package }],
      nextCursor: first._id,
      capabilities: { installPackages: true, attachProcessesToCardTypes: true },
      instructions: expect.stringContaining('package_attach_processes')
    })
    expect(ws.findAll).toHaveBeenCalledWith(
      marketplace.class.DefinitionPackageInstallation,
      { 'package.id': entry.id, 'package.author': author },
      { sort: { _id: SortingOrder.Ascending }, limit: 2, projection: { _id: 1, name: 1, package: 1 } }
    )
    await ws.call('package_installed', { after: first._id, limit: 1 })
    expect(ws.findAll).toHaveBeenLastCalledWith(
      marketplace.class.DefinitionPackageInstallation,
      { _id: { $gt: first._id } },
      { sort: { _id: SortingOrder.Ascending }, limit: 2, projection: { _id: 1, name: 1, package: 1 } }
    )
  })

  it('returns current local process IDs and edited graphs rather than treating the baseline as current', async () => {
    const ws = fixture()
    const installed = await installation()
    ws.findOne.mockResolvedValue(installed)
    const current: Process & DefinitionPackageOwner = {
      _id: 'local-review' as Ref<Process>,
      _class: process.class.Process,
      space: core.space.Model,
      modifiedOn: 2,
      modifiedBy: core.account.System,
      name: 'Locally customized review',
      description: '',
      rank: 'a',
      masterTag: 'card-type' as Process['masterTag'],
      context: {},
      definitionPackageInstallation: { id: installed._id, member: 'review' }
    }
    ws.modelDocuments.push(
      { ...current },
      {
        _id: 'new-state',
        _class: process.class.State,
        process: current._id,
        title: 'Local addition',
        rank: 'a'
      }
    )
    const result = await ws.call('package_inspect_installed', { installationId: installed._id })
    expect(result.structuredContent).toMatchObject({
      processes: [
        {
          member: 'review',
          processId: current._id,
          available: true,
          definition: { name: 'Locally customized review' },
          states: [{ _id: 'new-state', title: 'Local addition' }],
          baselineRequiredSlots: { approval: expect.objectContaining({ slotKind: 'process' }) },
          savedDestination: { bindings: { approval: 'local-approval' } }
        }
      ]
    })
    expect(ws.apply).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks missing or disconnected local members unavailable', async () => {
    const ws = fixture()
    const installed = await installation()
    ws.findOne.mockResolvedValue(installed)
    ws.modelDocuments.push({ _id: 'local-review', _class: process.class.Process, masterTag: 'card-type' })
    expect(
      (await ws.call('package_inspect_installed', { installationId: installed._id })).structuredContent
    ).toMatchObject({
      processes: [{ member: 'review', processId: 'local-review', available: false }]
    })
  })

  it('recognizes embedded processes through their installed card owner', async () => {
    const ws = fixture()
    const installed = await installation()
    const module = `version: 2
kind: card
cardTypes:
  purchase:
    label: Purchase
    extends: card:class:Card
    kind: 0
processes:
  review:
    label: Review
    masterTag: purchase
    states:
      done: {}
`
    installed.release = serializeDefinitionPackageRelease(
      await createDefinitionPackageRelease({ package: installed.package, source: module })
    )
    installed.identities.purchase = 'local-purchase'
    installed.destinations = {}
    ws.findOne.mockResolvedValue(installed)
    ws.modelDocuments.push(
      {
        _id: 'local-purchase',
        _class: card.class.MasterTag,
        definitionPackageInstallation: { id: installed._id, member: 'purchase' }
      },
      { _id: 'local-review', _class: process.class.Process, masterTag: 'local-purchase' }
    )
    expect(
      (await ws.call('package_inspect_installed', { installationId: installed._id })).structuredContent
    ).toMatchObject({
      processes: [{ member: 'review', processId: 'local-review', available: true, savedDestination: null }]
    })
  })

  it('rejects an installation whose recorded package metadata no longer matches its baseline', async () => {
    const ws = fixture()
    const installed = await installation()
    installed.package = { ...installed.package, version: '2.0.0' }
    ws.findOne.mockResolvedValue(installed)
    expect(JSON.stringify(await ws.call('package_inspect_installed', { installationId: installed._id }))).toContain(
      'package_identity_mismatch'
    )
  })

  it('does not reveal another workspace installation when it cannot be read', async () => {
    const ws = fixture()
    expect(
      JSON.stringify(await ws.call('package_inspect_installed', { installationId: 'hidden-installation' }))
    ).toContain('package_installation_not_found')
    expect(ws.findOne).toHaveBeenCalledWith(marketplace.class.DefinitionPackageInstallation, {
      _id: 'hidden-installation'
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
