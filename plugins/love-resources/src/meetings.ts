import core, { AccountRole, getCurrentAccount, type Ref } from '@hcengineering/core'
import love, {
  getFreeRoomPlace,
  MeetingStatus,
  TranscriptionState,
  RecordingState,
  type Room,
  RoomType,
  isOffice,
  RoomAccess,
  type MeetingMinutes
} from '@hcengineering/love'
import presentation, { getClient } from '@hcengineering/presentation'
import {
  closeMeetingMinutes,
  getLiveKitEndpoint,
  getRoomName,
  liveKitClient,
  loveClient,
  navigateToMeetingMinutes,
  navigateToOfficeDoc
} from './utils'
import { get } from 'svelte/store'
import { currentMeetingMinutes, infos, myInfo, myOffice, rooms, myConnectingSessionId, meetings } from './stores'
import { getCurrentEmployee, type Person } from '@hcengineering/contact'
import { getPersonByPersonRef } from '@hcengineering/contact-resources'
import { getMetadata } from '@hcengineering/platform'
import {
  cancelMeetingInvites,
  canStartCalls,
  sendInvites,
  trackCallMeeting,
  unsubscribeFromIncomingInvites
} from './invites'
import { lkIsConnecting } from './liveKitClient'

export let currentMeetingRoom: Ref<Room> | undefined
export let currentMeeting: Ref<MeetingMinutes> | undefined

export interface NewMeetingOptions {
  // Purpose of an ad-hoc meeting. A meeting in a personal office without it is a direct call.
  title?: string
  private?: boolean
}

export async function createMeeting (
  room: Room,
  meeting?: MeetingMinutes,
  options?: NewMeetingOptions
): Promise<MeetingMinutes | undefined> {
  if (room.access === RoomAccess.DND) {
    return
  }

  const client = getClient()
  const me = getCurrentEmployee()
  const currentPerson = await getPersonByPersonRef(me)

  if (isOffice(room) && room.person != null && room.person !== currentPerson?._id) {
    // Knock at someone else's office
    await sendInvites([room.person], undefined, { knock: true })
    return
  }

  // TODO: We need server atomic operation to create a meeting minutes with pending, or create one
  meeting =
    meeting ??
    (await client.findOne(love.class.MeetingMinutes, {
      attachedTo: room._id,
      status: { $in: [MeetingStatus.Active, MeetingStatus.Pending] }
    }))

  if (meeting !== undefined) {
    await joinMeeting(meeting)
    return meeting
  }

  // Guests do not start meetings
  if (!canStartCalls()) {
    return
  }

  // Create MeetingMinutes document before connecting to LiveKit (atomic apply -> Pending)
  meeting = await createMeetingDocument(room, options)
  await connectToMeeting(meeting, room)
  return meeting
}

/**
 * Start an ad-hoc meeting with a purpose. It is hosted in the personal office of the current user:
 * invited people join by the invite, others have to knock.
 */
export async function startAdHocMeeting (
  title: string,
  persons: Array<Ref<Person>>,
  isPrivate: boolean
): Promise<MeetingMinutes | undefined> {
  const office = get(myOffice)
  if (office === undefined) return
  const meeting = await createMeeting(office, undefined, { title, private: isPrivate })
  if (meeting !== undefined && persons.length > 0) {
    await sendInvites(persons, meeting._id)
  }
  return meeting
}

/**
 * Call people. A person with a personal office hosts the call there once the invite is accepted.
 * A person without an office (a guest) can not host a meeting, so the call is hosted in my office:
 * the meeting is started first and the invite leads to it.
 */
export async function callPersons (persons: Array<Ref<Person>>): Promise<void> {
  if (!canStartCalls()) return
  const me = getCurrentEmployee()
  const targets = persons.filter((it) => it !== me)
  if (targets.length === 0) return

  const office = get(myOffice)
  const withOffice = new Set<Ref<Person>>()
  for (const room of get(rooms)) {
    if (isOffice(room) && room.person != null) withOffice.add(room.person)
  }
  const needsHost = targets.some((it) => !withOffice.has(it))

  // In a meeting the invite leads to this meeting. While the connection is being established
  // the meeting is known by `currentMeeting` only.
  const myMeeting = currentMeeting ?? get(currentMeetingMinutes)?._id
  if (myMeeting !== undefined || !needsHost) {
    await sendInvites(targets, myMeeting)
    return
  }

  const meeting = office !== undefined ? await createMeeting(office) : undefined
  if (meeting !== undefined) {
    trackCallMeeting(meeting._id)
    await sendInvites(targets, meeting._id)
    return
  }
  // My office can not host the call (do not disturb): a person without an office can not answer, call the others
  await sendInvites(targets.filter((it) => withOffice.has(it)))
}

export async function leaveMeeting (): Promise<void> {
  // If we're still in the process of connecting, don't disconnect
  if (get(lkIsConnecting)) {
    return
  }

  const client = getClient()

  const currentParticipationInfo = get(myInfo)
  const office = get(myOffice)

  // People I am still calling must not join a meeting I am not in anymore
  const leaving = currentMeeting ?? currentParticipationInfo?.meeting
  if (leaving !== undefined) {
    await cancelMeetingInvites(leaving)
  }

  if (currentParticipationInfo === undefined) {
    // If there was no active ParticipantInfo, ensure we still disconnect/cleanup state
    await liveKitClient.disconnect()
    unsubscribeFromIncomingInvites()
    closeMeetingMinutes()
    currentMeeting = undefined
    currentMeetingRoom = undefined
    return
  }

  try {
    if (office === undefined) {
      await client.update(currentParticipationInfo, { room: love.ids.Reception, x: 0, y: 0 })
    } else {
      if (currentParticipationInfo.room !== office._id) {
        await client.update(currentParticipationInfo, { room: office._id, x: 0, y: 0 })
      } else if (get(currentMeetingMinutes)?.direct !== false) {
        // Kick all participants of a direct call in own office.
        // An ad-hoc meeting goes on while somebody is still in it.
        const allRooms = get(rooms)
        const participantsInfo = get(infos)
        const otherParticipants = participantsInfo.filter(
          (p) => p.room === office._id && p !== currentParticipationInfo
        )
        for (const participantInfo of otherParticipants) {
          const participantOffice = allRooms.find((r) => isOffice(r) && r.person === participantInfo.person)
          await client.update(participantInfo, { room: participantOffice?._id ?? love.ids.Reception, x: 0, y: 0 })
        }
      }
    }
  } catch (err: any) {
    // The presence is removed by the server when the connection closes.
    // A rejected update (a guest may not change it) must not keep the person in the call.
    console.warn('[leaveMeeting] Failed to update participant info:', err)
  }
  await liveKitClient.disconnect()
  currentMeeting = undefined
  currentMeetingRoom = undefined
}

export async function joinMeeting (meeting: MeetingMinutes): Promise<void> {
  const room = getRoomById(meeting.attachedTo as Ref<Room>)
  if (meeting.access === RoomAccess.DND) return

  // Check if this is the user's own office - allow direct connection without knock
  const isOwnOffice = room !== undefined && isOffice(room) && room.person === getCurrentEmployee()

  const officePerson = room != null ? (isOffice(room) ? room.person : undefined) : undefined
  if (officePerson != null && !isOwnOffice) {
    // Guests do not knock: they enter a meeting in a personal office by an invite only
    if (!canStartCalls()) return
    if (meeting.access === RoomAccess.Knock) {
      await sendInvites([officePerson], meeting._id, { knock: true })
      return
    }
  }

  await connectToMeeting(meeting)
}

export async function joinOrCreateMeetingByInvite (meetingId: Ref<MeetingMinutes>): Promise<void> {
  const client = getClient()

  // Retry finding meeting - it may take time to propagate
  let meeting: MeetingMinutes | undefined = get(meetings).find((it) => it._id === meetingId)
  let attempts = 0
  const maxAttempts = 20
  const delay = 100 // ms

  while (attempts < maxAttempts) {
    if (meeting === undefined) {
      meeting = await client.findOne(love.class.MeetingMinutes, { _id: meetingId })
    }

    if (meeting !== undefined) {
      break
    }

    attempts++
    if (attempts < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  if (meeting === undefined) {
    console.error('[joinOrCreateMeetingByInvite] MeetingMinutes not found after all retries', { meetingId })
    return
  }

  await connectToMeeting(meeting)
}

export async function kick (person: Ref<Person>): Promise<void> {
  // TODO: Need to rework a logic to kick a person from a personal meeting.
  const client = getClient()
  const allRooms = get(rooms)
  const participantsInfo = get(infos)
  const participantInfo = participantsInfo.find((p) => p.person === person)
  if (participantInfo === undefined) return
  const participantOffice = allRooms.find((r) => isOffice(r) && r.person === person)
  await client.update(participantInfo, { room: participantOffice?._id ?? love.ids.Reception, x: 0, y: 0 })
}

async function connectToMeeting (mm: MeetingMinutes, room?: Room): Promise<void> {
  if (getCurrentAccount().role === AccountRole.ReadOnlyGuest) {
    return
  }
  if (currentMeeting === mm._id) {
    return
  }

  if (currentMeeting !== undefined) {
    await leaveMeeting()
  }

  currentMeeting = mm._id

  try {
    if (mm.attachedToClass === love.class.Room) {
      room = room ?? (await getClient().findOne<Room>(mm.attachedToClass, { _id: mm.attachedTo as Ref<Room> }))
      currentMeetingRoom = room?._id
    }

    await navigateToOfficeDoc(mm) // TODO: Select room?
    await moveToMeetingRoom(mm, room)

    // Resolve current person so we can cleanup pending entries after connect
    const me = getCurrentEmployee()
    const currentPerson = await getPersonByPersonRef(me)
    if (currentPerson == null) {
      // Could not resolve current person: unwind so a later attempt is not blocked by the guard above.
      currentMeeting = undefined
      currentMeetingRoom = undefined
      return
    }
    const token = await loveClient.getRoomToken(mm)
    const wsURL = getLiveKitEndpoint()

    // Mark local session as connecting (prevents accidental disconnects while connecting)
    const sessionId = getMetadata(presentation.metadata.SessionId) ?? null
    myConnectingSessionId.set(sessionId)

    await liveKitClient.connect(wsURL, token, room?.type === RoomType.Video)
    await navigateToMeetingMinutes(mm)

    // Connection completed successfully: clear connecting flag
    myConnectingSessionId.set(null)
  } catch (err: any) {
    console.error('[connectToMeeting] Error connecting:', err)
    // Ensure local connecting flag is cleared on error
    myConnectingSessionId.set(null)
    // Reset meeting state so the `currentMeeting === mm._id` guard above does not
    // permanently block a retry after a failed connect.
    currentMeeting = undefined
    currentMeetingRoom = undefined
    throw err
  }
}

async function moveToMeetingRoom (mm: MeetingMinutes, room?: Room): Promise<void> {
  const me = getCurrentEmployee()
  const currentPerson = await getPersonByPersonRef(me)
  const client = getClient()
  const myParticipation = get(myInfo)
  if (mm === undefined || currentPerson == null) return

  if (myParticipation?.meeting === mm._id) return
  if (mm.attachedTo === undefined) return

  const roomParticipants = get(infos).filter((p) => p.meeting === mm._id)
  let place: { x: number, y: number } | undefined
  if (room !== undefined) {
    place = getFreeRoomPlace(room, roomParticipants, me)
  }
  const sessionId = getMetadata(presentation.metadata.SessionId) ?? null

  const currentInfo = get(myInfo)
  if (currentInfo !== undefined) {
    // Update existing ParticipantInfo (created by server via webhook)
    await client.diffUpdate(currentInfo, {
      x: place?.x ?? 0,
      y: place?.y ?? 0,
      meeting: mm._id,
      room: room?._id,
      sessionId
    })
  }
  // ParticipantInfo creation is handled by the server when it receives
  // the participant_joined webhook from LiveKit. Client only updates
  // position/room if ParticipantInfo already exists.
}

async function createMeetingDocument (room: Room, options?: NewMeetingOptions): Promise<MeetingMinutes> {
  const client = getClient()
  const title = options?.title?.trim() ?? ''
  const direct = isOffice(room) && title === ''

  while (true) {
    // First, check if there is an Active or Pending meeting already
    const meeting = await client.findOne(love.class.MeetingMinutes, {
      attachedTo: room._id,
      status: { $in: [MeetingStatus.Active, MeetingStatus.Pending] }
    })
    if (meeting !== undefined) {
      return meeting
    }

    // Use apply() to atomically create MeetingMinutes with Pending status
    const ops = client.apply(`create_meeting_${room._id}`)
    // Ensure no MeetingMinutes for this room exists at the time of commit
    ops.notMatch(love.class.MeetingMinutes, {
      attachedTo: room._id,
      status: { $in: [MeetingStatus.Active, MeetingStatus.Pending] }
    })
    const newMeetingId = await ops.addCollection(
      love.class.MeetingMinutes,
      core.space.Workspace,
      room._id,
      love.class.Room,
      'meetings',
      {
        description: null,
        status: MeetingStatus.Pending,
        transcriptionState: TranscriptionState.NotStarted,
        recordingState: RecordingState.NotStarted,
        title: title !== '' ? title : await getNewMeetingTitle(room),
        language: room.language,
        access: room.access,
        startWithRecording: room.startWithRecording ?? false,
        startWithTranscription: room.startWithTranscription ?? false,
        direct,
        private: direct || options?.private === true
      }
    )
    try {
      await ops.commit()
      const meeting = await client.findOne(love.class.MeetingMinutes, { _id: newMeetingId })
      if (meeting !== undefined) {
        return meeting
      }
    } catch (err: any) {
      // Concurrent creation happened — pick the existing one with Active/Pending status (if available)
      const existing = await client.findOne(love.class.MeetingMinutes, {
        attachedTo: room._id,
        status: { $in: [MeetingStatus.Active, MeetingStatus.Pending] }
      })
      if (existing !== undefined) return existing
      throw err
    }
    // Retry with a delay
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

async function getNewMeetingTitle (room: Room): Promise<string> {
  const date = new Date()
    .toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    })
    .replace(',', ' at')
  return `${await getRoomName(room)} ${date}`
}

function getRoomById (roomId: Ref<Room>): Room | undefined {
  const allRooms = get(rooms)
  return allRooms.find((p) => p._id === roomId)
}
