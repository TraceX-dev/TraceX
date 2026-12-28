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

import contact, { getName, type Contact, type Person } from '@hcengineering/contact'
import type { Class, Doc, Hierarchy, Ref, TxOperations } from '@hcengineering/core'
import type { AgentMention, AgentOperation } from '@hcengineering/collaborator-client'
import type { AgentMentionReference } from '@hcengineering/text-agent'
import type { AgentActor } from './access'

export class MentionResolutionFailure extends Error {
  constructor (
    readonly opIndex: number,
    readonly code: 'FORBIDDEN' | 'INVALID_OPERATION',
    message: string
  ) {
    super(message)
    this.name = 'MentionResolutionFailure'
  }
}

class MentionTargetFailure extends Error {
  constructor (
    readonly code: 'FORBIDDEN' | 'INVALID_OPERATION',
    message: string
  ) {
    super(message)
    this.name = 'MentionTargetFailure'
  }
}

async function resolveMention (
  client: TxOperations,
  hierarchy: Hierarchy,
  target: AgentMention
): Promise<AgentMentionReference> {
  const id = target.id
  const classId = target.class as Ref<Class<Doc>>
  if (id.trim() === '' || classId.trim() === '') {
    throw new MentionTargetFailure('INVALID_OPERATION', 'Mention target requires nonempty id and class.')
  }
  const isEmployeeMixin = classId === contact.mixin.Employee
  const isPerson = hierarchy.isDerived(classId, contact.class.Person)
  const isOrganization = hierarchy.isDerived(classId, contact.class.Organization)
  if (!isEmployeeMixin && !isPerson && !isOrganization) {
    throw new MentionTargetFailure('FORBIDDEN', 'Only Person, Employee, and Organization mentions are allowed.')
  }
  const doc = isEmployeeMixin
    ? await client.findOne<Person>(contact.class.Person, { _id: id as Ref<Person> })
    : await client.findOne<Doc>(classId, { _id: id as Ref<Doc> })
  if (doc === undefined) {
    throw new MentionTargetFailure('FORBIDDEN', 'Mention target does not exist or is not accessible.')
  }
  if (isEmployeeMixin && !hierarchy.hasMixin(doc, contact.mixin.Employee)) {
    throw new MentionTargetFailure('FORBIDDEN', 'Mention target is not an Employee.')
  }
  if (
    !hierarchy.isDerived(doc._class, contact.class.Person) &&
    !hierarchy.isDerived(doc._class, contact.class.Organization)
  ) {
    throw new MentionTargetFailure('FORBIDDEN', 'Only Person, Employee, and Organization mentions are allowed.')
  }
  const label = getName(hierarchy, doc as Contact)
  if (label.trim() === '') {
    throw new MentionTargetFailure('INVALID_OPERATION', 'Mention target has no display name.')
  }
  return { id: doc._id, objectclass: doc._class, label }
}

export async function resolveMentionReferences (
  actor: AgentActor,
  ops: readonly AgentOperation[]
): Promise<Map<number, AgentMentionReference>> {
  const result = new Map<number, AgentMentionReference>()
  const targets: Array<{ opIndex: number, mention: AgentMention }> = []
  for (let opIndex = 0; opIndex < ops.length; opIndex++) {
    const op = ops[opIndex]
    if (op.op === 'insert_mention') targets.push({ opIndex, mention: op.mention })
  }
  if (targets.length === 0) return result

  const client = await actor.readClientFactory()
  try {
    const hierarchy = client.getHierarchy()
    const cache = new Map<string, Promise<AgentMentionReference>>()
    for (const { opIndex, mention } of targets) {
      const key = `${mention.class}\u0000${mention.id}`
      let pending = cache.get(key)
      if (pending === undefined) {
        pending = resolveMention(client, hierarchy, mention)
        cache.set(key, pending)
      }
      try {
        result.set(opIndex, await pending)
      } catch (error: unknown) {
        if (error instanceof MentionTargetFailure) {
          throw new MentionResolutionFailure(opIndex, error.code, error.message)
        }
        throw error
      }
    }
  } finally {
    await client.close()
  }
  return result
}
