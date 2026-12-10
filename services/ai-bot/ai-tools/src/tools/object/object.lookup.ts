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

import { type PlatformContext, createTool, toolFail, toolOk } from '@hcengineering/ai-core'
import contact, { combineName } from '@hcengineering/contact'
import core, {
  SortingOrder,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Ref,
  type SortingQuery,
  type WithLookup
} from '@hcengineering/core'
import { Type, type Static } from 'typebox'
import { CollaborativeFieldsSchema, getCollaborativeFields } from '../shared/collaborative-document'

import {
  buildClassSummary,
  buildSpaceSummary,
  ClassSummarySchema,
  getDocumentTitle,
  SpaceSummarySchema
} from '../shared'
import { objectLookupToolId } from './tool-ids'

const ObjectQueryFilterSchema = Type.Object(
  {
    key: Type.String({
      description: 'Object field key to filter by.'
    }),
    value: Type.Any({
      description: 'TxOperations.findAll query value for this field.'
    })
  },
  {
    description: 'Object query field value.'
  }
)

const ObjectQuerySortSchema = Type.Object(
  {
    key: Type.String({
      description: 'Object field key to sort by.'
    }),
    value: Type.Enum(['asc', 'desc'], {
      description: 'Sort direction.'
    })
  },
  {
    description: 'Object sort field direction.'
  }
)

export const ObjectLookupInputSchema = Type.Object(
  {
    classId: Type.String({
      description: 'Class or mixin identifier to list objects for.'
    }),
    name: Type.Optional(
      Type.String({
        minLength: 1,
        description: 'Exact, case-sensitive title or name to resolve for a Reference field. Use this without query.'
      })
    ),
    query: Type.Optional(
      Type.Array(ObjectQueryFilterSchema, {
        description:
          'Optional TxOperations.findAll query by object fields. Each item is converted to a query record entry as key: value.'
      })
    ),
    sort: Type.Optional(
      Type.Array(ObjectQuerySortSchema, {
        description:
          'Optional TxOperations.findAll sort by object fields. Each item is converted to a sort record entry as key: asc/desc. Defaults to modifiedOn desc.'
      })
    ),
    limit: Type.Optional(
      Type.Number({
        default: 50,
        maximum: 200,
        description: 'Maximum number of lookup results. Defaults to 50.'
      })
    )
  },
  {
    description: 'Parameters for generic object lookup.'
  }
)

export const ObjectLookupOutputSchema = Type.Object(
  {
    results: Type.Array(
      Type.Object(
        {
          collaborativeFields: CollaborativeFieldsSchema,
          id: Type.String({
            description: 'Stable object identifier.'
          }),
          title: Type.String({
            description: 'Lookup result title.'
          }),
          class: ClassSummarySchema,
          space: SpaceSummarySchema
        },
        {
          description: 'Compact object lookup result.'
        }
      ),
      {
        description: 'Object lookup results.'
      }
    ),
    nameMatch: Type.Optional(
      Type.Enum(['none', 'unique', 'ambiguous'], {
        description: 'Name resolution for a name lookup. Ask the user to clarify when none or ambiguous.'
      })
    )
  },
  {
    description: 'Generic object lookup results.'
  }
)

type ObjectLookupInput = Static<typeof ObjectLookupInputSchema>
type ObjectLookupOutput = Static<typeof ObjectLookupOutputSchema>
type ObjectQueryEntry = Static<typeof ObjectQueryFilterSchema>
type ObjectSortEntry = Static<typeof ObjectQuerySortSchema>

export const objectLookupTool = createTool({
  name: objectLookupToolId,
  title: 'Find objects by class',
  description:
    'List accessible workspace objects by class or mixin. For a Reference field, pass its target class or mixin ID ' +
    'and the name to resolve. Use the object ID for a unique match and ask the user to clarify when none or ambiguous.',
  inputSchema: ObjectLookupInputSchema,
  outputSchema: ObjectLookupOutputSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true
  },
  execute: async (args: ObjectLookupInput, toolCtx: PlatformContext) => {
    const { hierarchy } = toolCtx

    const classId = args.classId as Ref<Class<Doc>>
    const limit = args.limit ?? 50
    const options: FindOptions<Doc> & { limit: number } = {
      limit,
      sort: toSortRecord(args.sort),
      lookup: { space: core.class.Space }
    }

    const name = args.name?.trim()
    if (name === '' || (name !== undefined && (args.query?.length ?? 0) > 0)) {
      return toolFail('Supply a nonempty name or a query for object lookup.', 'invalid_object_lookup')
    }
    if (name !== undefined && limit < 1) {
      return toolFail('Name lookup requires a limit of at least 1.', 'invalid_object_lookup')
    }
    const named = name === undefined ? undefined : await lookupByName(toolCtx, classId, name, options)
    const docs = named?.docs ?? (await toolCtx.client.findAll(classId, toQueryRecord(args.query), options))

    const output: ObjectLookupOutput = {
      ...(named !== undefined ? { nameMatch: named.match } : {}),
      results: await Promise.all(
        docs.map(async (doc) => {
          const docClass = doc._class as Ref<Class<Doc>>
          const classSummary = await buildClassSummary(hierarchy, docClass)
          const space = doc.$lookup?.space

          return {
            id: doc._id,
            title: await getDocumentTitle(toolCtx, doc),
            collaborativeFields: await getCollaborativeFields(toolCtx, doc),
            class: classSummary,
            space: buildSpaceSummary(doc.space, space)
          }
        })
      )
    }

    return toolOk(output)
  }
})

interface NameLookupResult {
  docs: WithLookup<Doc>[]
  match: NonNullable<ObjectLookupOutput['nameMatch']>
}

async function lookupByName (
  { client, hierarchy }: PlatformContext,
  classId: Ref<Class<Doc>>,
  name: string,
  options: FindOptions<Doc> & { limit: number }
): Promise<NameLookupResult> {
  const names = [name]
  if (hierarchy.isDerived(hierarchy.getBaseClass(classId), contact.class.Person)) {
    const parts = name.split(/\s+/)
    // Person names are stored as lastName,firstName.
    for (let index = 1; index < parts.length; index++) {
      const left = parts.slice(0, index).join(' ')
      const right = parts.slice(index).join(' ')
      names.push(combineName(left, right), combineName(right, left))
    }
  }

  // Object access checks can filter the limited result while still reporting the visible total.
  const findMatches = async (query: DocumentQuery<Doc>): Promise<FindResult<Doc>> => {
    const docs = await client.findAll(classId, query, { ...options, limit: Math.max(2, options.limit), total: true })
    if (docs.length === 0 && docs.total === 1) {
      return await client.findAll(classId, query, { ...options, limit: undefined, total: true })
    }
    return docs
  }
  const [byTitle, byName] = await Promise.all([findMatches({ title: name }), findMatches({ name: { $in: names } })])
  const docs = Array.from(new Map([...byTitle, ...byName].map((doc) => [doc._id, doc])).values())
  const ambiguous = docs.length > 1 || byTitle.total > 1 || byName.total > 1
  const match: NameLookupResult['match'] = ambiguous ? 'ambiguous' : docs.length === 1 ? 'unique' : 'none'
  return { docs: docs.slice(0, options.limit), match }
}

function toQueryRecord (query: ObjectQueryEntry[] | undefined): DocumentQuery<Doc> {
  return Object.fromEntries((query ?? []).map(({ key, value }) => [key, value]))
}

function toSortRecord (sort: ObjectSortEntry[] | undefined): SortingQuery<Doc> {
  const entries = sort !== undefined && sort.length > 0 ? sort : [{ key: 'modifiedOn', value: 'desc' as const }]
  return Object.fromEntries(
    entries.map(({ key, value }) => [key, value === 'asc' ? SortingOrder.Ascending : SortingOrder.Descending])
  ) as SortingQuery<Doc>
}
