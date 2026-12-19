import { type Ref } from '@hcengineering/core'
import { type Room } from '@hcengineering/love'
import { getDefaultMeetingRoom, isMeetingRoomMissing } from '../meetingData'

const office = 'office' as Ref<Room>
const room = 'room' as Ref<Room>

describe('getDefaultMeetingRoom', () => {
  it('preselects the office for a meeting without a room', () => {
    expect(getDefaultMeetingRoom({ isMeeting: true }, office)).toBe(office)
    expect(getDefaultMeetingRoom({ isMeeting: true, room: null }, office)).toBe(office)
  })

  it('keeps the chosen room', () => {
    expect(getDefaultMeetingRoom({ isMeeting: true, room }, office)).toBeUndefined()
  })

  it('does nothing for a plain event', () => {
    expect(getDefaultMeetingRoom({}, office)).toBeUndefined()
    expect(getDefaultMeetingRoom({ isMeeting: false }, office)).toBeUndefined()
  })

  it('has no default when the user has no office', () => {
    expect(getDefaultMeetingRoom({ isMeeting: true }, undefined)).toBeUndefined()
  })
})

describe('isMeetingRoomMissing', () => {
  it('is true for a meeting without a room', () => {
    expect(isMeetingRoomMissing({ isMeeting: true })).toBe(true)
    expect(isMeetingRoomMissing({ isMeeting: true, room: null })).toBe(true)
  })

  it('is false for a meeting with a room', () => {
    expect(isMeetingRoomMissing({ isMeeting: true, room })).toBe(false)
  })

  it('is false for a plain event', () => {
    expect(isMeetingRoomMissing({})).toBe(false)
    expect(isMeetingRoomMissing({ isMeeting: false, room: null })).toBe(false)
  })
})
