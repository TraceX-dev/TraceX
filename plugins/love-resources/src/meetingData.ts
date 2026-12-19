import { type Ref } from '@hcengineering/core'
import { type Room } from '@hcengineering/love'

/**
 * State of the "Create meeting" extension of the event creation dialog
 */
export interface MeetingDataState {
  isMeeting?: boolean
  room?: Ref<Room> | null
  invalid?: boolean
}

/**
 * The room to preselect for a meeting: the user's office, unless a room is already chosen
 */
export function getDefaultMeetingRoom (state: MeetingDataState, office: Ref<Room> | undefined): Ref<Room> | undefined {
  if (state.isMeeting !== true || state.room != null) return undefined
  return office
}

/**
 * A meeting cannot be created without a room
 */
export function isMeetingRoomMissing (state: MeetingDataState): boolean {
  return state.isMeeting === true && state.room == null
}
