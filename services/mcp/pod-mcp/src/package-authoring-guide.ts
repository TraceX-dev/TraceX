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

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { packageAttachProcessesToolId, packageAuthoringGuideToolId } from './tools/package/tool-ids'

const EXAMPLES = [
  'change-request.card.yaml',
  'risk-management-reactive.card.yaml',
  'risk-management.card.yaml',
  'review-task.process.yaml',
  'approval.process.yaml',
  'estimate-review.process.yaml',
  'purchase-approval.process.yaml',
  'procurement-workspace.card.yaml'
]

const LIVE_ATTACHMENT_GUIDE = `For an existing card type or tag, read card_master_tag_details and inspect the exact Marketplace release with package_inspect. A workspace maintainer or owner with package authoring access can call ${packageAttachProcessesToolId} with the local typeId and the inspected id, author, version and contentHash. Group bindings by process member key and use the inspected externalSlots. Attribute slots use stored field keys and model slots use compatible local IDs. The tool installs every member on the selected type and resolves locked dependencies with their recorded destinations. Check the result with package_inspect_installed. Identical attachments reuse the existing installation.`

function adaptGuideForMcp (guide: string): string {
  return guide
    .replace('It never installs or publishes through MCP.', 'Draft writes save the private artifact for review.')
    .replace('; direct installation and attachment of existing workspace types remain unavailable through MCP.', '.')
    .replace(
      'To attach an additional independent package to an existing type without changing a parent package draft, use **Processes → From Marketplace** in the UI.',
      `${LIVE_ATTACHMENT_GUIDE} The UI also offers **Processes → From Marketplace**.`
    )
}

/** Reads the canonical authoring documentation shipped alongside the MCP bundle. */
export async function readPackageAuthoringGuide (section = 'Start here'): Promise<Record<string, unknown>> {
  let directory = resolve(__dirname, 'authoring')
  let guide: string
  try {
    guide = await readFile(resolve(directory, 'authoring.md'), 'utf8')
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'ENOENT') throw error
    directory = resolve(__dirname, '../../../../plugins/process/docs')
    guide = await readFile(resolve(directory, 'authoring.md'), 'utf8')
  }
  guide = adaptGuideForMcp(guide)
  const headings = [...guide.matchAll(/^(#{1,4}) (.+)$/gm)]
  const sections = headings.map((heading) => heading[2])
  const examples = EXAMPLES.map((name) => `example:${name}`)
  if (section === 'schema') {
    return { section, content: await readFile(resolve(directory, 'authoring-v2.schema.json'), 'utf8') }
  }
  if (examples.includes(section)) {
    return {
      section,
      content: await readFile(resolve(directory, 'examples', section.slice('example:'.length)), 'utf8')
    }
  }
  const index = headings.findIndex((heading) => heading[2] === section)
  if (index === -1) {
    throw new Error(`Unknown guide section; call ${packageAuthoringGuideToolId} without a section to list sections`)
  }
  const heading = headings[index]
  const next = headings.slice(index + 1).find((item) => item[1].length <= heading[1].length)
  return {
    section,
    content: guide.slice(heading.index, next?.index),
    ...(section === 'Start here'
      ? {
          sections,
          examples,
          instructions:
            'Read Design preferences first, then only relevant sections. Read Reusing a Marketplace process for package_attach_processes on existing card types and package_add_dependency on package drafts. Resolve technical choices yourself; record assumptions in the review. Validate and save the requested private draft.'
        }
      : {})
  }
}
