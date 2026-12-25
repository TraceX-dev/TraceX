//
// Copyright © 2026 Intabia Fusion.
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

import { getCurrentEmployee, getCurrentEmployeeSpace, type Person } from '@hcengineering/contact'
import { AccountRole, getCurrentAccount, hasAccountRole, type Ref } from '@hcengineering/core'
import love, { type MeetingMinutes, type UserMeetingInvite } from '@hcengineering/love'
import { createQuery, getClient, playSound } from '@hcengineering/presentation'
import { type PopupResult } from '@hcengineering/ui'
import { derived, get, writable, type Writable } from 'svelte/store'
import { getRoomGuests } from './guest-list'
import { lkIsConnecting } from './liveKitClient'
import { createMeeting, currentMeeting, joinOrCreateMeetingByInvite, leaveMeeting } from './meetings'
import { currentMeetingMinutes, infos } from './stores'
import { lk } from './utils'

export const inviteRequestSecondsToLive = 30

let requestPopup: PopupResult | undefined
let responsePopup: PopupResult | undefined

export const allInvites: Writable<UserMeetingInvite[]> = writable([])

// All invites we send to somebody.
export const outgoingInvitesStore = derived(allInvites, (all) => {
  const outgoing = all.filter((it) => it.kind === 'invite-request')
  void checkAndJoinIfRecipientJoined(outgoing)
  return outgoing
})

// All waiting for confirmation
export const incomingInvitesStore = derived(allInvites, (all) => {
  const now = Date.now()
  const incoming = all.filter((it) => it.kind === 'invite-response' && it.status === 'pending' && it.expiresAt > now)

  if (incoming.length > 0 && stopIncomingSound == null) {
    stopIncomingSound = playIncomingSound()
  } else if (incoming.length === 0 && stopIncomingSound != null) {
    void stopIncomingInviteSound()
  }

  return incoming
})

// Active sound stop function
let stopIncomingSound: Promise<(() => void) | null> | undefined

// Query for incoming invite-response (created by server trigger in recipient's space)
const incomingInvitesQuery = createQuery(true)

/**
 * Guests are called and invited, but they do not call, invite or start meetings themselves.
 * The server rejects such transactions of a guest as well.
 */
export function canStartCalls (): boolean {
  return hasAccountRole(getCurrentAccount(), AccountRole.User)
}

// A call to a person without a personal office (a guest) is hosted in the office of the caller:
// the meeting is started before the invite is sent. It is left when nobody answers the call.
let callMeeting: Ref<MeetingMinutes> | undefined
let callInviteSeen = false
let callAccepted = false

const CALL_LEAVE_RETRY_MS = 500
const CALL_LEAVE_RETRIES = 20

export function trackCallMeeting (meeting: Ref<MeetingMinutes>): void {
  callMeeting = meeting
  callInviteSeen = false
  callAccepted = false
}

/**
 * Decides by the outgoing invites whether the tracked call is over.
 * Returns the meeting to leave: all its invites are gone and nobody has accepted.
 */
function getUnansweredCallMeeting (outgoing: UserMeetingInvite[]): Ref<MeetingMinutes> | undefined {
  if (callMeeting === undefined) return
  const invites = outgoing.filter((it) => it.meeting === callMeeting)
  if (invites.length > 0) {
    callInviteSeen = true
    if (invites.some((it) => it.status === 'accepted')) callAccepted = true
    return
  }
  // The invites have not reached the query yet
  if (!callInviteSeen) return
  const meeting = callMeeting
  const accepted = callAccepted
  callMeeting = undefined
  return accepted ? undefined : meeting
}

async function leaveUnansweredCall (meeting: Ref<MeetingMinutes>): Promise<void> {
  // A meeting can not be left while the connection is being established
  for (let i = 0; i < CALL_LEAVE_RETRIES && get(lkIsConnecting); i++) {
    await new Promise((resolve) => setTimeout(resolve, CALL_LEAVE_RETRY_MS))
  }
  // A new call may reuse the meeting while we wait
  if (currentMeeting !== meeting || callMeeting === meeting) return
  const me = getCurrentEmployee()
  const hasOthers =
    get(infos).some((it) => it.meeting === meeting && it.person !== me && it.kind !== 'agent') ||
    getRoomGuests(lk.remoteParticipants.values()).length > 0
  if (!hasOthers) {
    await leaveMeeting()
  }
}

export interface InviteRequest {
  from: Ref<Person>
  meetingId: string
}

export interface InviteResponse {
  from: Ref<Person>
  meetingId: string
  accept: boolean
}

/**
 * Send meeting invites to multiple persons
 * Shows popup for sender with cancel button
 */
export async function sendInvites (
  persons: Array<Ref<Person>>,
  meeting?: Ref<MeetingMinutes>,
  options?: { knock?: boolean }
): Promise<void> {
  if (!canStartCalls()) {
    return
  }

  const currentPerson = getCurrentEmployee()
  if (currentPerson === undefined) {
    return
  }

  // Filter out self-invites
  const validPersons = persons.filter((p) => p !== currentPerson)
  if (validPersons.length === 0) {
    return
  }

  closeInvitesPopup()

  // Check if we're in a meeting
  const meetingId = meeting ?? get(currentMeetingMinutes)?._id

  const mySpace = getCurrentEmployeeSpace()

  if (mySpace === undefined) {
    return
  }

  const expiresAt = Date.now() + inviteRequestSecondsToLive * 1000

  const client = getClient()
  for (const person of validPersons) {
    // Use per-person apply with notMatch to prevent duplicate pending invites
    const apply = client.apply('create-invite:' + currentPerson + ':' + person)
    apply.notMatch(love.class.UserMeetingInvite, {
      kind: 'invite-request',
      from: currentPerson,
      to: person,
      status: 'pending'
    })
    await apply.createDoc(love.class.UserMeetingInvite, mySpace, {
      kind: 'invite-request',
      from: currentPerson,
      to: person,
      expiresAt,
      status: 'pending',
      ...(meetingId !== undefined && { meeting: meetingId }),
      ...(options?.knock === true && { knock: true })
    })
    await apply.commit()
  }
}

/**
 * Close the invite request popup
 */
export function closeInvitesPopup (): void {
  requestPopup?.close()
  requestPopup = undefined
}

/**
 * Close the invite response popup
 */
export function closeResponsePopup (): void {
  responsePopup?.close()
  responsePopup = undefined
}

/**
 * Cancel all invites for a meeting
 */
export async function cancelInvites (
  meetingId: Ref<MeetingMinutes> | undefined,
  invites: UserMeetingInvite[]
): Promise<void> {
  const client = getClient()
  const currentPerson = getCurrentEmployee()
  if (currentPerson === undefined) return

  try {
    // Cancel them
    for (const invite of invites) {
      await client.remove(invite)
    }
  } catch (error) {
    console.warn('Failed to cancel invites:', error)
  }

  closeInvitesPopup()
}

/**
 * Cancel my pending invites to a meeting I leave: nobody should answer a call of a person who is gone.
 * Removing an invite-request makes the server remove the invite of the recipient.
 */
export async function cancelMeetingInvites (meeting: Ref<MeetingMinutes>): Promise<void> {
  const pending = get(allInvites).filter(
    (it) => it.kind === 'invite-request' && it.meeting === meeting && it.status === 'pending'
  )
  if (pending.length === 0) return

  const client = getClient()
  for (const invite of pending) {
    try {
      await client.remove(invite)
    } catch (error) {
      console.warn('Failed to cancel invite:', error)
    }
  }
  closeInvitesPopup()
}

/**
 * Subscribe to incoming meeting invites
 * Called when app starts
 * We read ALL UserMeetingInvite from our personal space, then separate by kind:
 * - invite-request: outgoing invites from us, track status changes
 * - invite-response: incoming invites to us, show accept/decline panel
 */
export function subscribeToIncomingInvites (): void {
  const mySpace = getCurrentEmployeeSpace()
  if (mySpace === undefined) return

  incomingInvitesQuery.query(love.class.UserMeetingInvite, { space: mySpace }, (invites) => {
    allInvites.set(invites)
  })
}

/**
 * Respond to an invite request (accept or decline)
 * This function is called from IncomingInvitePanel component
 * Updates invite-response, server trigger syncs to invite-request
 */
export async function responseToInviteRequest (invite: UserMeetingInvite, accept: boolean): Promise<void> {
  const client = getClient()
  const me = getCurrentEmployee()
  if (me === undefined) return

  try {
    if (accept) {
      // Check if this is an invite to an existing meeting
      if (invite.meeting !== undefined) {
        // Join existing meeting
        await joinOrCreateMeetingByInvite(invite.meeting)
        await client.update(invite, { status: 'accepted' })
      } else {
        // Create new meeting in MY office (the recipient's office)
        const myOffice = await client.findOne(love.class.Office, {
          person: me
        })

        if (myOffice !== undefined) {
          // Create meeting in MY office and join
          const meeting = await createMeeting(myOffice)

          if (meeting !== undefined) {
            // Update invite-response with meeting reference
            await client.update(invite, {
              status: 'accepted',
              meeting: meeting._id
            })
          } else {
            // If meeting creation failed, decline the invite
            await client.update(invite, { status: 'declined' })
          }
        } else {
          // A person without an office (a guest) can not host a call: the caller has to start the meeting
          await client.update(invite, { status: 'declined' })
        }
      }
    } else {
      // Just decline the invite
      await client.update(invite, { status: 'declined' })
    }
  } catch (error) {
    console.warn('Failed to respond to invite:', error)
  }
}

/**
 * Play sound for incoming invites
 */
async function playIncomingSound (): Promise<(() => void) | null> {
  try {
    // Stop previous sound if playing
    await stopIncomingInviteSound()
    return (await playSound(love.sound.Knock, true)) ?? null
  } catch (err) {
    console.error('Error playing sound:', err)
  }
  return null
}

/**
 * Stop incoming invite sound
 */
export async function stopIncomingInviteSound (): Promise<void> {
  if (stopIncomingSound != null) {
    const stop = await stopIncomingSound
    stop?.()
    stopIncomingSound = undefined
  }
}

/**
 * Unsubscribe from incoming invites
 */
export function unsubscribeFromIncomingInvites (): void {
  incomingInvitesQuery.unsubscribe()
}

export async function checkAndJoinIfRecipientJoined (invites: UserMeetingInvite[]): Promise<void> {
  const client = getClient()
  const me = getCurrentEmployee()
  if (me === undefined) return

  // Decided before the first await: the invites change while they are processed below
  const unanswered = getUnansweredCallMeeting(invites)
  if (unanswered !== undefined) {
    void leaveUnansweredCall(unanswered)
  }

  // Use cached outgoing invite-requests instead of querying
  for (const invite of invites) {
    if (invite.status === 'accepted' && invite.meeting !== undefined) {
      // Check if we're already in this meeting
      const currentMeeting = get(currentMeetingMinutes)
      if (currentMeeting?._id === invite.meeting) {
        // Already joined, delete the invite request
        await client.remove(invite)
      } else {
        // Try to join the meeting
        await joinOrCreateMeetingByInvite(invite.meeting)
        // After successful join, delete the invite
        await client.removeDoc(love.class.UserMeetingInvite, invite.space, invite._id)
      }
    } else if (invite.status === 'declined') {
      // Remove declined or expired invites
      await client.removeDoc(love.class.UserMeetingInvite, invite.space, invite._id)
    }
  }
}
