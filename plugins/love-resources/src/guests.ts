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

import { AccountRole, getCurrentAccount, hasAccountRole, type Ref } from '@hcengineering/core'
import type { MeetingGuest, MeetingGuestInvite, MeetingMinutes } from '@hcengineering/love'
import { getMetadata, translate, type IntlString } from '@hcengineering/platform'
import presentation, { createQuery } from '@hcengineering/presentation'
import { getCurrentLanguage } from '@hcengineering/theme'
import { addNotification, NotificationSeverity, showPopup } from '@hcengineering/ui'
import { SimpleNotification } from '@hcengineering/view-resources'
import { RoomEvent } from 'livekit-client'
import { derived, get, readable, writable } from 'svelte/store'

import GuestInvitesPopup from './components/meeting/guests/GuestInvitesPopup.svelte'
import GuestRequestNotification from './components/meeting/guests/GuestRequestNotification.svelte'
import { buildGuestInviteLink, getRoomGuests, hasNewRequest, sortRequests, type RoomGuest } from './guest-list'
import { lkSessionConnected } from './liveKitClient'
import { getLoveClient, LoveServiceError } from './loveClient'
import love from './plugin'
import { currentMeetingMinutes } from './stores'
import { lk } from './utils'

const roomEvents = [
  RoomEvent.Connected,
  RoomEvent.Reconnected,
  RoomEvent.Disconnected,
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected
] as const

/** Guests without an account in the room this session is connected to. */
export const roomGuests = readable<RoomGuest[]>([], (set) => {
  const update = (): void => {
    set(getRoomGuests(lk.remoteParticipants.values()))
  }
  for (const event of roomEvents) lk.on(event, update)
  update()
  return () => {
    for (const event of roomEvents) lk.off(event, update)
  }
})

/** Members who may admit and remove guests, as the love service allows it: only from within the meeting. */
export const canModerateGuests = derived(
  lkSessionConnected,
  (connected) => connected && hasAccountRole(getCurrentAccount(), AccountRole.User)
)

/** Requests to join the current meeting; empty for those who can not decide on them. */
export const guestRequests = writable<MeetingGuest[]>([])

export const guestsPopupOpen = writable<boolean>(false)

const requestsQuery = createQuery(true)

const moderatedMeeting = derived([canModerateGuests, currentMeetingMinutes], ([allowed, meeting]) =>
  allowed ? meeting?._id : undefined
)

/** Follow requests to join the current meeting. Returns a function that stops it. */
export function subscribeToGuestRequests (): () => void {
  const known = new Set<Ref<MeetingGuest>>()

  const unsubscribe = moderatedMeeting.subscribe((meeting) => {
    known.clear()
    guestRequests.set([])
    if (meeting === undefined) {
      requestsQuery.unsubscribe()
      return
    }
    requestsQuery.query(love.class.MeetingGuest, { attachedTo: meeting, status: 'waiting' }, (res) => {
      const waiting = sortRequests(res)
      guestRequests.set(waiting)
      if (hasNewRequest(known, waiting) && !get(guestsPopupOpen)) {
        void notifyAboutRequests()
      }
    })
  })

  return () => {
    unsubscribe()
    requestsQuery.unsubscribe()
    guestRequests.set([])
  }
}

async function notifyAboutRequests (): Promise<void> {
  const title = await translate(love.string.WaitingRoom, {}, getCurrentLanguage())
  addNotification(title, '', GuestRequestNotification, undefined, NotificationSeverity.Info, 'love-guest-requests')
}

export async function admitGuest (guest: MeetingGuest): Promise<void> {
  await runGuestAction(async () => {
    await getLoveClient().admitGuest(guest.attachedTo, guest._id)
  })
}

export async function admitAllGuests (meeting: Ref<MeetingMinutes>): Promise<void> {
  await runGuestAction(async () => {
    await getLoveClient().admitAllGuests(meeting)
  })
}

export async function denyGuest (guest: MeetingGuest): Promise<void> {
  await runGuestAction(async () => {
    await getLoveClient().denyGuest(guest.attachedTo, guest._id)
  })
}

export async function muteGuest (
  meeting: Ref<MeetingMinutes>,
  guest: Ref<MeetingGuest>,
  track: 'microphone' | 'camera'
): Promise<void> {
  await runGuestAction(async () => {
    await getLoveClient().muteGuest(meeting, guest, track)
  })
}

export async function removeGuest (meeting: Ref<MeetingMinutes>, guest: Ref<MeetingGuest>): Promise<void> {
  await runGuestAction(async () => {
    await getLoveClient().removeGuest(meeting, guest)
  })
}

export interface CreatedGuestInvite {
  inviteId: Ref<MeetingGuestInvite>
  link: string
}

/** Create a link for guests. The love service keeps only a hash of it, so it can not be shown again. */
export async function createGuestInviteLink (meeting: Ref<MeetingMinutes>): Promise<CreatedGuestInvite | undefined> {
  let created: CreatedGuestInvite | undefined
  await runGuestAction(async () => {
    const { inviteId, token } = await getLoveClient().createGuestInvite(meeting)
    const front = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
    created = { inviteId, link: buildGuestInviteLink(front, token) }
  })
  return created
}

export function showGuestInvites (meeting: MeetingMinutes): void {
  showPopup(GuestInvitesPopup, { meeting }, 'top')
}

const failureMessages: Record<string, IntlString> = {
  'meeting-full': love.string.GuestLimitReached,
  'not-in-meeting': love.string.GuestActionNotInMeeting,
  'already-decided': love.string.GuestAlreadyDecided,
  'too-many-invites': love.string.TooManyGuestInvites,
  'meeting-not-available': love.string.GuestPageFinished
}

/** Run an action of the love service and tell the member when it fails. */
export async function runGuestAction (action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } catch (err: any) {
    console.error('Guest action failed', err)
    const code = err instanceof LoveServiceError ? err.code : undefined
    const message = (code !== undefined ? failureMessages[code] : undefined) ?? love.string.GuestActionFailed
    const language = getCurrentLanguage()
    addNotification(
      await translate(love.string.Error, {}, language),
      await translate(message, {}, language),
      SimpleNotification,
      undefined,
      NotificationSeverity.Error
    )
  }
}
