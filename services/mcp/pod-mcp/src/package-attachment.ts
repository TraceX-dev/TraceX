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

import card, { type MasterTag } from '@hcengineering/card'
import core, { AccountRole, roleOrder, type AccountUuid, type Ref } from '@hcengineering/core'
import marketplace, {
  DefinitionPackageError,
  getDefinitionPackageProcessSlots,
  parseDefinitionPackageRelease,
  prepareDefinitionPackageTreeInstallation,
  resolveDefinitionPackageDependencies,
  type DefinitionPackageDestination,
  type DefinitionPackageInstallation,
  type DefinitionPackageOwner
} from '@hcengineering/marketplace'
import process, { authoringDataEqual, type Process } from '@hcengineering/process'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import { createHash } from 'node:crypto'
import type { TraceXAuthInfo } from './auth'
import { stagePackageInstallation } from './package-installation'
import {
  applyPackageToDoTitles,
  installedToDoTitlesMatch,
  resolvePackageToDoTitles,
  todoTitlesSchema
} from './package-todo-titles'
import {
  getPackageCatalog,
  PackageDiscoveryError,
  readCatalogPackageRelease,
  type PackageToolExecutor
} from './package-discovery'
import { meWorkspacesToolId } from './tools/me/tool-ids'
import {
  packageAttachProcessesToolId,
  packageInspectInstalledToolId,
  packageInspectToolId
} from './tools/package/tool-ids'
import type { WorkspaceConnection } from './workspace'

interface AttachProcessesInput {
  workspace: string
  typeId: string
  id: string
  author: string
  version: string
  contentHash: string
  bindings?: Record<string, Record<string, string>>
  todoTitles?: Record<string, string>
}

async function attachProcesses (
  args: AttachProcessesInput,
  connection: WorkspaceConnection,
  marketplaceUrl: string | undefined,
  accountToken: string
): Promise<Record<string, unknown>> {
  if (!(roleOrder[connection.role] >= roleOrder[AccountRole.Maintainer])) {
    throw new PackageDiscoveryError(
      'package_attachment_forbidden',
      'Attaching processes requires a workspace maintainer or owner'
    )
  }
  const client = connection.client
  const typeId = args.typeId as Ref<MasterTag>
  const target = await client.findOne(core.class.Class, { _id: typeId, space: core.space.Model })
  if (
    target === undefined ||
    (target._class !== card.class.MasterTag && target._class !== card.class.Tag) ||
    ('removed' in target && target.removed === true)
  ) {
    throw new PackageDiscoveryError(
      'invalid_card_type_id',
      'Use an active card type or tag ID from card_master_tag_details'
    )
  }

  const catalog = getPackageCatalog(marketplaceUrl, accountToken)
  const author = args.author as AccountUuid
  const { release } = await readCatalogPackageRelease(catalog, { id: args.id, author }, args.version)
  if (release.contentHash !== args.contentHash) {
    throw new PackageDiscoveryError(
      'package_content_conflict',
      'The content hash does not match; inspect the release again'
    )
  }
  if (release.definition.kind !== 'process') {
    throw new DefinitionPackageError('kind', 'Select a Marketplace process package to attach')
  }
  const todoTitles = resolvePackageToDoTitles(release.definition, args.todoTitles)

  const members = release.definition.docs.filter((doc) => doc._class === process.class.Process) as unknown as Process[]
  const bindings = args.bindings ?? {}
  for (const member of Object.keys(bindings)) {
    if (!members.some((definition) => definition._id === member)) {
      throw new DefinitionPackageError(`bindings.${member}`, 'Unknown process member')
    }
  }
  const destinations: Record<string, DefinitionPackageDestination> = Object.fromEntries(
    members.map((member) => {
      const values = Object.hasOwn(bindings, member._id) ? bindings[member._id] : {}
      const slots = getDefinitionPackageProcessSlots(member, members)
      for (const key of Object.keys(values)) {
        if (!Object.hasOwn(slots, key)) {
          throw new DefinitionPackageError(`bindings.${member._id}.${key}`, 'Unknown external slot')
        }
      }
      return [member._id, { masterTag: typeId, bindings: values }]
    })
  )

  const installationQuery = {
    space: core.space.Configuration,
    'package.id': args.id,
    'package.author': author,
    'package.version': args.version
  }
  const result = (
    id: Ref<DefinitionPackageInstallation>,
    installation: Pick<DefinitionPackageInstallation, 'identities' | 'dependencies'>,
    created: boolean
  ): Record<string, unknown> => ({
    installationId: id,
    created,
    typeId,
    package: release.package,
    contentHash: release.contentHash,
    processes: members.map((member) => ({ member: member._id, processId: installation.identities[member._id] })),
    dependencyInstallations: installation.dependencies ?? {}
  })
  const existing = await client.findAll(marketplace.class.DefinitionPackageInstallation, installationQuery)
  let incomplete: Ref<DefinitionPackageInstallation> | undefined
  let titleConflict: Ref<DefinitionPackageInstallation> | undefined
  for (const installation of existing) {
    if (
      authoringDataEqual(installation.destinations, destinations) &&
      (await parseDefinitionPackageRelease(installation.release)).contentHash === release.contentHash
    ) {
      const ids = members.map((member) => installation.identities[member._id] as Ref<Process>)
      const current = await client.findAll<Process & DefinitionPackageOwner>(process.class.Process, {
        masterTag: typeId,
        _id: { $in: ids.filter((id) => id !== undefined) }
      })
      if (
        members.every((member, index) =>
          current.some(
            (doc) =>
              doc._id === ids[index] &&
              doc.definitionPackageInstallation?.id === installation._id &&
              doc.definitionPackageInstallation.member === member._id
          )
        )
      ) {
        if (await installedToDoTitlesMatch(client, installation.identities, todoTitles)) {
          return result(installation._id, installation, false)
        }
        titleConflict = installation._id
        continue
      }
      incomplete = installation._id
    }
  }
  if (titleConflict !== undefined) {
    throw new PackageDiscoveryError(
      'todo_title_conflict',
      `The existing installation ${titleConflict} has different To-do titles. Inspect it with ${packageInspectInstalledToolId}.`
    )
  }
  if (incomplete !== undefined) {
    throw new PackageDiscoveryError(
      'package_attachment_conflict',
      `Some members of installation ${incomplete} are unavailable. Inspect it with ${packageInspectInstalledToolId}.`
    )
  }

  const resolved = await resolveDefinitionPackageDependencies(
    release,
    async (dependency) => (await readCatalogPackageRelease(catalog, dependency, dependency.version)).release
  )
  // Generate the same root ID for equivalent requests so the conditional batch can reject a concurrent retry.
  const keys = Object.keys(destinations)
    .sort()
    .map((member) => {
      const values = destinations[member].bindings
      return [
        member,
        Object.keys(values)
          .sort()
          .map((key) => [key, values[key]])
      ]
    })
  const id = createHash('sha256')
    .update(JSON.stringify([packageAttachProcessesToolId, release.contentHash, typeId, keys]))
    .digest('hex')
    .slice(0, 24) as Ref<DefinitionPackageInstallation>
  const hierarchy = client.getHierarchy()
  const prepared = await prepareDefinitionPackageTreeInstallation(
    resolved,
    destinations,
    id,
    client.getModel(),
    hierarchy
  )
  applyPackageToDoTitles(prepared, todoTitles)
  const batch = client.apply(typeId)
  batch.match(target._class, { _id: typeId, space: core.space.Model, removed: { $ne: true } })
  await stagePackageInstallation(batch, hierarchy, prepared)
  if ((await batch.commit()).result) return result(id, prepared.installation, true)

  const concurrent = await client.findOne(marketplace.class.DefinitionPackageInstallation, {
    ...installationQuery,
    _id: id
  })
  if (
    concurrent?.release === prepared.installation.release &&
    authoringDataEqual(concurrent.destinations, destinations) &&
    (await installedToDoTitlesMatch(client, concurrent.identities, todoTitles))
  ) {
    return result(id, concurrent, authoringDataEqual(concurrent.identities, prepared.installation.identities))
  }
  throw new PackageDiscoveryError(
    'package_attachment_conflict',
    'The attachment could not be applied. Reload the type and package installations before retrying.'
  )
}

/** Registers installation of a verified process package on an existing workspace card type. */
export function registerPackageAttachmentTool (
  server: McpServer,
  execute: PackageToolExecutor,
  auth: TraceXAuthInfo,
  marketplaceUrl?: string
): void {
  server.registerTool(
    packageAttachProcessesToolId,
    {
      title: 'Attach Marketplace processes to card type',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      description: `Install an exact Marketplace process package and its locked dependencies on an existing card type or tag after the user requests attachment. Requires a workspace maintainer or owner. Use card_master_tag_details for typeId and ${packageInspectToolId} for the release identity, content hash, member keys and external slots. Supply all external bindings grouped by member key; attribute slots take stored field keys, and model slots take local IDs. To customize displayed To-do titles during import, pass todoTitles keyed by actionId from the inspected todoActions. Returns the installation ID and local process IDs. Reuses an identical installation. Use ${packageInspectInstalledToolId} to inspect the installed graph.`,
      inputSchema: fromJsonSchema<AttachProcessesInput>({
        type: 'object',
        properties: {
          workspace: { type: 'string', minLength: 1, description: `Exact workspace ID from ${meWorkspacesToolId}.` },
          typeId: { type: 'string', minLength: 1 },
          id: { type: 'string', minLength: 1 },
          author: { type: 'string', minLength: 1 },
          version: { type: 'string', minLength: 1, maxLength: 200 },
          contentHash: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
          todoTitles: todoTitlesSchema,
          bindings: {
            type: 'object',
            additionalProperties: { type: 'object', additionalProperties: { type: 'string', minLength: 1 } }
          }
        },
        required: ['workspace', 'typeId', 'id', 'author', 'version', 'contentHash'],
        additionalProperties: false
      })
    },
    async (args) =>
      await execute(
        packageAttachProcessesToolId,
        args.workspace,
        async (connection) => await attachProcesses(args, connection, marketplaceUrl, auth.extra.accountToken)
      )
  )
}
