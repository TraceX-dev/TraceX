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

import activity, {
  type DisplayDocUpdateMessage,
  type DocAttributeUpdates,
  type DocUpdateMessage
} from '@hcengineering/activity'
import core, { type Class, type Doc, type DocumentQuery, type FindOptions, type Ref } from '@hcengineering/core'

// Every change of a markup attribute (a card content, a description) is stored in the activity
// with the full new and previous markup, which is only shown after "Show more" is pressed.
// On a document edited many times these values are megabytes, so the activity feed loads
// such messages without them and the values are loaded when the diff is opened.

/**
 * Stands for a new markup value that was not loaded with the activity feed.
 */
export const valueNotLoaded = '#activity:value-not-loaded'

/**
 * Stands for a previous markup value that was not loaded with the activity feed.
 * It differs from {@link valueNotLoaded} because combining messages drops new values equal to the previous one.
 */
export const prevValueNotLoaded = '#activity:prev-value-not-loaded'

export const markupUpdatesClass: Ref<Class<Doc>> = core.class.TypeMarkup

/**
 * Query for doc update messages holding markup values, to be combined with a document query.
 */
export const markupUpdatesQuery: DocumentQuery<DocUpdateMessage> = {
  'attributeUpdates.attrClass': markupUpdatesClass
}

/**
 * Query for all the other activity messages, to be combined with a document query.
 */
export const otherMessagesQuery: DocumentQuery<DocUpdateMessage> = {
  'attributeUpdates.attrClass': { $ne: markupUpdatesClass }
}

// Typed as records over the interfaces: a field added to DocUpdateMessage or DocAttributeUpdates
// fails compilation here until it is listed, instead of silently missing for markup changes.
const messageFields: Record<Exclude<keyof DocUpdateMessage, 'attributeUpdates'>, 1> = {
  _id: 1,
  // LiveQuery adds _class to the projection object it is given; listing it here keeps the options
  // equal between calls, otherwise Activity.svelte re-subscribes on every update of the document.
  _class: 1,
  space: 1,
  modifiedOn: 1,
  modifiedBy: 1,
  createdOn: 1,
  createdBy: 1,
  attachedTo: 1,
  attachedToClass: 1,
  collection: 1,
  isPinned: 1,
  repliedPersons: 1,
  lastReply: 1,
  replies: 1,
  reactions: 1,
  editedOn: 1,
  objectId: 1,
  objectClass: 1,
  txId: 1,
  action: 1,
  updateCollection: 1
}

const attributeUpdatesFields: Record<Exclude<keyof DocAttributeUpdates, 'set' | 'prevValue'>, 1> = {
  attrKey: 1,
  attrClass: 1,
  added: 1,
  removed: 1,
  isMixin: 1
}

/**
 * Everything of a doc update message except `attributeUpdates.set` and `attributeUpdates.prevValue`.
 */
export const markupUpdatesProjection = {
  ...messageFields,
  ...Object.fromEntries(Object.keys(attributeUpdatesFields).map((key) => [`attributeUpdates.${key}`, 1]))
} as unknown as FindOptions<DocUpdateMessage>['projection']

/**
 * Puts placeholders in place of the values left out by {@link markupUpdatesProjection}.
 * Messages that came with their values (created while the feed is open) are left as is.
 */
export function withValuePlaceholders<T extends DocUpdateMessage> (messages: T[]): T[] {
  return messages.map((message) => {
    const updates = message.attributeUpdates
    if (updates === undefined || updates.set !== undefined) {
      return message
    }
    return {
      ...message,
      attributeUpdates: {
        ...updates,
        added: updates.added ?? [],
        removed: updates.removed ?? [],
        set: [valueNotLoaded],
        prevValue: prevValueNotLoaded
      }
    }
  })
}

export function hasValuePlaceholders (value: unknown, prevValue: unknown): boolean {
  return value === valueNotLoaded || prevValue === prevValueNotLoaded
}

export interface AttributeValues {
  value: string | number | null | undefined
  prevValue: any
}

/**
 * Loads the values shown as a diff for a message of the activity feed.
 * For combined messages the new value is the one of the last message and the previous value is the one of the first.
 */
export async function loadAttributeValues (
  findAll: (
    _class: Ref<Class<DocUpdateMessage>>,
    query: DocumentQuery<DocUpdateMessage>,
    options: FindOptions<DocUpdateMessage>
  ) => Promise<DocUpdateMessage[]>,
  message: DisplayDocUpdateMessage,
  current: AttributeValues
): Promise<AttributeValues> {
  const needValue = current.value === valueNotLoaded
  const needPrevValue = current.prevValue === prevValueNotLoaded
  if (!needValue && !needPrevValue) {
    return current
  }

  const firstId = message.combinedMessagesIds?.[0] ?? message._id
  const ids = new Set<Ref<DocUpdateMessage>>()
  if (needValue) ids.add(message._id)
  if (needPrevValue) ids.add(firstId)

  // The feed shows messages of archived spaces too.
  const loaded = await findAll(
    activity.class.DocUpdateMessage,
    { _id: { $in: Array.from(ids) } },
    { showArchived: true }
  )
  const byId = new Map(loaded.map((it) => [it._id, it.attributeUpdates]))

  return {
    value: needValue ? byId.get(message._id)?.set?.[0] : current.value,
    prevValue: needPrevValue ? byId.get(firstId)?.prevValue : current.prevValue
  }
}
