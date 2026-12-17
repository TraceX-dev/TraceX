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

import chunter, { type Discussion, getDiscussionTitle } from '@hcengineering/chunter'
import { type Doc } from '@hcengineering/core'
import { getResource, translate } from '@hcengineering/platform'
import { type TriggerControl } from '@hcengineering/server-core'
import { getTextPresenter } from '@hcengineering/server-notification-resources'

/**
 * Separates the owner object title from the discussion name in notification titles.
 * @public
 */
export const DISCUSSION_TITLE_SEPARATOR = ' › '

/**
 * "Owner title › Discussion name", or the discussion name alone when the owner has no title.
 * @public
 */
export function formatDiscussionNotificationTitle (ownerTitle: string | undefined, title: string): string {
  const owner = ownerTitle?.trim() ?? ''
  return owner === '' ? title : `${owner}${DISCUSSION_TITLE_SEPARATOR}${title}`
}

async function findOwnerTitle (discussion: Discussion, control: TriggerControl): Promise<string | undefined> {
  const { hierarchy } = control
  if (!hierarchy.hasClass(discussion.attachedToClass)) return undefined
  const presenter = getTextPresenter(discussion.attachedToClass, hierarchy)
  if (presenter === undefined) return undefined
  const owner = (
    await control.findAll(control.ctx, discussion.attachedToClass, { _id: discussion.attachedTo }, { limit: 1 })
  )[0]
  if (owner === undefined) return undefined
  return await (
    await getResource(presenter.presenter)
  )(owner, control)
}

// The title is built for every receiver of a message, so the owner is read once per request.
// A failure is remembered as well, so it is reported once and not for every receiver.
async function getOwnerTitle (discussion: Discussion, control: TriggerControl): Promise<string | undefined> {
  // Not every caller provides the request cache (e.g. the AI tools use their own context).
  const cache = control.contextCache as Map<string, string | undefined> | undefined
  const key = `discussionOwnerTitle:${discussion.attachedTo}`
  if (cache?.has(key) === true) return cache.get(key)
  let title: string | undefined
  try {
    title = await findOwnerTitle(discussion, control)
  } catch (err: any) {
    // The title is decoration: a broken owner presenter must not stop the notification.
    control.ctx.warn('Cannot get the discussion owner title', { discussion: discussion._id, err: err?.message })
  }
  cache?.set(key, title)
  return title
}

/**
 * Notification title (inbox, push, email) of a discussion. Discussion names repeat across objects
 * ("General" of every card), so the owner object title goes first.
 * @public
 */
export async function DiscussionTextPresenter (doc: Doc, control: TriggerControl): Promise<string> {
  const discussion = doc as Discussion
  const title = getDiscussionTitle(discussion) ?? (await translate(chunter.string.UntitledDiscussion, {}))
  return formatDiscussionNotificationTitle(await getOwnerTitle(discussion, control), title)
}
