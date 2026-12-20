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

import { toolFail, toolOk, type PlatformContext } from '@hcengineering/ai-core'
import card, { type MasterTag, type Tag } from '@hcengineering/card'
import type { DocumentQuery, Hierarchy, Ref, TxOperations } from '@hcengineering/core'
import { translate } from '@hcengineering/platform'

interface TagSelector {
  id?: string
  name?: string
}

/** Reads the displayed name from the tag definition. */
export async function getTagDisplayName (tag: Tag): Promise<string> {
  return typeof tag.label === 'string' && tag.label.trim() !== '' ? await translate(tag.label, {}) : tag._id
}

/** Lists tags whose mixin base applies to the given card type, including inherited tags. */
export async function getApplicableTags (
  client: TxOperations,
  hierarchy: Hierarchy,
  masterTagId: Ref<MasterTag>,
  query: DocumentQuery<Tag> = {}
): Promise<Tag[]> {
  const tags = await client.findAll(card.class.Tag, query)
  const ancestors = hierarchy.getAncestors(masterTagId)
  return tags.filter((tag) => {
    try {
      const base = hierarchy.getBaseClass(tag._id)
      return masterTagId === base || ancestors.includes(base)
    } catch {
      return false
    }
  })
}

function normalizeName (name: string): string {
  return name.trim().normalize('NFC').toLowerCase()
}

/** Resolves tag IDs and displayed names before writing any card or mixin data. */
export async function resolveTagSelections<T extends TagSelector> (
  { client, hierarchy }: PlatformContext,
  masterTagId: Ref<MasterTag>,
  selections: readonly T[],
  invalidTagCode: string
): Promise<ReturnType<typeof toolOk<Array<T & { id: Ref<Tag> }>>> | ReturnType<typeof toolFail>> {
  if (selections.length === 0) return toolOk([])
  if (selections.some(({ id, name }) => (id === undefined) === (name === undefined))) {
    return toolFail('Supply exactly one tag ID or name per tag.', invalidTagCode)
  }
  const hasNames = selections.some(({ name }) => name !== undefined)
  const ids = selections.flatMap(({ id }) => (id === undefined ? [] : [id as Ref<Tag>]))
  const tags = (
    await getApplicableTags(client, hierarchy, masterTagId, {
      removed: { $ne: true },
      ...(hasNames ? {} : { _id: { $in: ids } })
    })
  ).filter((tag) => tag.removed !== true)
  const namedTags = hasNames
    ? await Promise.all(tags.map(async (tag) => ({ id: tag._id, name: await getTagDisplayName(tag) })))
    : []
  const resolved: Array<T & { id: Ref<Tag> }> = []
  for (const selection of selections) {
    if (selection.name !== undefined) {
      const name = normalizeName(selection.name)
      const matches = namedTags.filter((tag) => name !== '' && normalizeName(tag.name) === name)
      if (matches.length > 1) {
        return toolFail(
          `Multiple applicable tags are named ${selection.name.trim()}. Use a tag ID.`,
          'ambiguous_tag_name',
          {
            details: { candidates: matches }
          }
        )
      }
      if (matches.length === 0) {
        return toolFail(`No applicable active tag is named ${selection.name.trim()}.`, invalidTagCode)
      }
      resolved.push({ ...selection, id: matches[0].id })
    } else {
      const tag = tags.find((tag) => tag._id === selection.id)
      if (tag === undefined) {
        return toolFail(`Tag ${selection.id} is not applicable to card type ${masterTagId}.`, invalidTagCode)
      }
      resolved.push({ ...selection, id: tag._id })
    }
  }
  return toolOk(resolved)
}
