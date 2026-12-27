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

import core, { type Doc, type Ref, type TxOperations } from '@hcengineering/core'
import { DefinitionPackageError, type PreparedDefinitionPackageTree } from '@hcengineering/marketplace'
import process, {
  createContext,
  parseContext,
  type AuthoringNativeDocument,
  type ProcessAuthoringResult,
  type Step,
  type Transition
} from '@hcengineering/process'

export const todoTitlesSchema = {
  type: 'object',
  description: 'New To-do titles keyed by the actionId from todoActions in the inspected draft or release.',
  additionalProperties: { type: 'string', pattern: '\\S' }
}

interface ToDoActionLocation {
  actionId: string
  transitionId: string
  processMember: string
}

interface PackageToDoAction extends ToDoActionLocation {
  title: string | null
}

interface ToDoTitleOverride extends ToDoActionLocation {
  title: string
}

/** Lists user-visible To-do titles using the original package action IDs. */
export function describePackageToDoActions (definition: ProcessAuthoringResult): PackageToDoAction[] {
  return definition.docs
    .filter((doc) => doc._class === process.class.Transition)
    .flatMap((doc) => {
      const transition = doc as AuthoringNativeDocument & Pick<Transition, 'actions' | 'process'>
      return transition.actions
        .filter((action) => action.methodId === process.method.CreateToDo)
        .map((action) => ({
          actionId: action._id,
          transitionId: transition._id,
          processMember: transition.process,
          title: typeof action.params.title === 'string' ? action.params.title : null
        }))
    })
}

/** Resolves request keys against the exact source installed by this operation. */
export function resolvePackageToDoTitles (
  definition: ProcessAuthoringResult,
  titles: Record<string, string> | undefined
): ToDoTitleOverride[] {
  const entries = Object.entries(titles ?? {})
  if (entries.length === 0) return []
  const actions = new Map(describePackageToDoActions(definition).map((action) => [action.actionId, action]))
  return entries.map(([id, value]) => {
    const action = actions.get(id)
    if (action === undefined) {
      throw new DefinitionPackageError(`todoTitles.${id}`, 'Use a CreateToDo action ID from the package')
    }
    const title = value.trim()
    if (title === '') throw new DefinitionPackageError(`todoTitles.${id}`, 'Provide a nonempty To-do title')
    return { ...action, title }
  })
}

function titleParameter (title: string): string {
  // Context-shaped text supplied as a title must still be displayed literally.
  return parseContext(title) === undefined ? title : createContext({ type: 'const', key: '', value: title })
}

function findToDoAction (
  transitions: ReadonlyMap<string, Transition>,
  identities: Readonly<Record<string, string>>,
  override: ToDoTitleOverride
): Step<Doc> | undefined {
  const transition = transitions.get(identities[override.transitionId])
  if (transition === undefined || transition.process !== identities[override.processMember]) return undefined
  return transition.actions.find(
    (step) => step._id === identities[override.actionId] && step.methodId === process.method.CreateToDo
  )
}

/** Applies local title changes before the installation batch is staged. */
export function applyPackageToDoTitles (prepared: PreparedDefinitionPackageTree, overrides: ToDoTitleOverride[]): void {
  if (overrides.length === 0) return
  const transitions = prepared.documents.filter((doc): doc is Transition => doc._class === process.class.Transition)
  const byId = new Map<string, Transition>(transitions.map((doc) => [doc._id, doc]))
  for (const override of overrides) {
    const action = findToDoAction(byId, prepared.installation.identities, override)
    if (action === undefined) {
      throw new DefinitionPackageError(
        `todoTitles.${override.actionId}`,
        'The To-do action could not be mapped to the installation'
      )
    }
    action.params = { ...action.params, title: titleParameter(override.title) }
  }
}

/** Checks the requested titles when an equivalent installation already exists. */
export async function installedToDoTitlesMatch (
  client: TxOperations,
  identities: Readonly<Record<string, string>>,
  overrides: ToDoTitleOverride[]
): Promise<boolean> {
  if (overrides.length === 0) return true
  const ids = new Set(overrides.map(({ transitionId }) => identities[transitionId] as Ref<Transition> | undefined))
  if (ids.has(undefined)) return false
  const transitions = await client.findAll(process.class.Transition, {
    _id: { $in: [...ids].filter((id) => id !== undefined) },
    space: core.space.Model
  })
  const byId = new Map<string, Transition>(transitions.map((doc) => [doc._id, doc]))
  return overrides.every(
    (override) => findToDoAction(byId, identities, override)?.params.title === titleParameter(override.title)
  )
}
