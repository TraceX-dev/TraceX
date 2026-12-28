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

import { type PlatformContext } from '@hcengineering/ai-core'
import contact, { getName, type Contact, type Person } from '@hcengineering/contact'
import { type Class, type Doc, type Ref } from '@hcengineering/core'
import { MarkupNodeType, type MarkupNode } from '@hcengineering/text-core'

export class MentionError extends Error {
  readonly code = 'invalid_mention'

  constructor (message: string) {
    super(message)
    this.name = 'MentionError'
  }
}

export interface MentionTarget {
  id: string
  class: string
}

export interface ResolvedMention {
  id: string
  objectclass: string
  label: string
}

export interface MentionResolver {
  resolve: (target: MentionTarget) => Promise<ResolvedMention>
}

async function resolveMention (ctx: PlatformContext, target: MentionTarget): Promise<ResolvedMention> {
  const id = target.id
  const classId = target.class
  if (id.trim() === '' || classId.trim() === '') {
    throw new MentionError('Mention target requires nonempty id and class.')
  }
  const hierarchy = ctx.hierarchy
  const classRef = classId as Ref<Class<Doc>>
  const isEmployeeMixin = classRef === contact.mixin.Employee
  const isPerson = hierarchy.isDerived(classRef, contact.class.Person)
  const isOrganization = hierarchy.isDerived(classRef, contact.class.Organization)
  if (!isEmployeeMixin && !isPerson && !isOrganization) {
    throw new MentionError('Only Person, Employee, and Organization mentions are allowed.')
  }
  const doc = isEmployeeMixin
    ? await ctx.client.findOne<Person>(contact.class.Person, { _id: id as Ref<Person> })
    : await ctx.client.findOne<Doc>(classRef, { _id: id as Ref<Doc> })
  if (doc === undefined) {
    throw new MentionError('Mention target does not exist or is not accessible.')
  }
  if (isEmployeeMixin && !hierarchy.hasMixin(doc, contact.mixin.Employee)) {
    throw new MentionError('Mention target is not an Employee.')
  }
  if (
    !hierarchy.isDerived(doc._class, contact.class.Person) &&
    !hierarchy.isDerived(doc._class, contact.class.Organization)
  ) {
    throw new MentionError('Only Person, Employee, and Organization mentions are allowed.')
  }
  const label = getName(hierarchy, doc as Contact)
  if (label.trim() === '') {
    throw new MentionError('Mention target has no display name.')
  }
  return { id: doc._id, objectclass: doc._class, label }
}

export function createMentionResolver (ctx: PlatformContext): MentionResolver {
  const cache = new Map<string, Promise<ResolvedMention>>()
  return {
    resolve: async (target) => {
      const key = `${target.class}\u0000${target.id}`
      let pending = cache.get(key)
      if (pending === undefined) {
        pending = resolveMention(ctx, target)
        cache.set(key, pending)
      }
      return await pending
    }
  }
}

async function resolveNode (node: MarkupNode, resolver: MentionResolver): Promise<MarkupNode> {
  if (node.type === MarkupNodeType.reference) {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : ''
    const objectclass = typeof node.attrs?.objectclass === 'string' ? node.attrs.objectclass : ''
    const resolved = await resolver.resolve({ id, class: objectclass })
    return {
      type: MarkupNodeType.reference,
      attrs: {
        id: resolved.id,
        objectclass: resolved.objectclass,
        label: resolved.label
      }
    }
  }
  if (node.content === undefined) return node
  return {
    ...node,
    content: await Promise.all(node.content.map(async (child) => await resolveNode(child, resolver)))
  }
}

export function hasMarkupReferences (markup: MarkupNode): boolean {
  if (markup.type === MarkupNodeType.reference) return true
  return markup.content?.some(hasMarkupReferences) ?? false
}

export async function resolveMarkupMentions (
  ctx: PlatformContext,
  markup: MarkupNode,
  resolver: MentionResolver = createMentionResolver(ctx)
): Promise<MarkupNode> {
  return await resolveNode(markup, resolver)
}
