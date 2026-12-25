import { concatLink, type Ref } from '@hcengineering/core'
import love, {
  RecordingState,
  type MeetingGuest,
  type MeetingGuestInvite,
  type MeetingMinutes,
  type Room
} from '@hcengineering/love'
import { getMetadata } from '@hcengineering/platform'
import { getPlatformToken } from './utils'
import { getCurrentEmployee } from '@hcengineering/contact'
import { getPersonByPersonRef } from '@hcengineering/contact-resources'
import { Analytics } from '@hcengineering/analytics'
import { selectedRoomPlace } from './stores'
import { get } from 'svelte/store'

export function getLoveClient (): LoveClient {
  return new LoveClient()
}

/** A refusal of the love service; `code` tells the reason when the service gives one. */
export class LoveServiceError extends Error {
  constructor (
    readonly status: number,
    readonly code?: string
  ) {
    super(`Love service refused: ${status} ${code ?? ''}`)
  }
}

export class LoveClient {
  async getRoomToken (meetingMinutes: MeetingMinutes): Promise<string> {
    return await this.refreshRoomToken(meetingMinutes)
  }

  async updateSessionLanguage (mm: MeetingMinutes, room: Room): Promise<void> {
    try {
      const endpoint = this.getLoveEndpoint()
      const token = getPlatformToken()

      await fetch(concatLink(endpoint, '/language'), {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          meetingId: mm._id,
          language: room.language
        })
      })
    } catch (err: any) {
      Analytics.handleError(err)
      console.error(err)
    }
  }

  async record (mm: MeetingMinutes): Promise<void> {
    try {
      const endpoint = this.getLoveEndpoint()
      const token = getPlatformToken()
      if (mm.recordingState === RecordingState.Recording) {
        await fetch(concatLink(endpoint, '/stopRecord'), {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            meetingId: mm._id,
            title: mm.title
          })
        })
      } else {
        await fetch(concatLink(endpoint, '/startRecord'), {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            meetingId: mm._id,
            title: mm.title
          })
        })
      }
    } catch (err: any) {
      Analytics.handleError(err)
      console.error(err)
    }
  }

  private getLoveEndpoint (): string {
    const endpoint = getMetadata(love.metadata.ServiceEndpoint)
    if (endpoint === undefined) {
      throw new Error('Love service endpoint not found')
    }

    return endpoint
  }

  private async refreshRoomToken (meetingMinutes: MeetingMinutes): Promise<string> {
    const endpoint = this.getLoveEndpoint()
    if (endpoint === undefined) {
      throw new Error('Love service endpoint not found')
    }
    const myPerson = await getPersonByPersonRef(getCurrentEmployee())
    if (myPerson == null) {
      throw new Error('Cannot find current person')
    }
    const platformToken = getPlatformToken()

    const place = get(selectedRoomPlace)

    let x: number | undefined
    let y: number | undefined

    if (meetingMinutes.attachedTo === place?._id && place != null) {
      x = place.x
      y = place.y
    }

    const res = await fetch(concatLink(endpoint, '/getToken'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${platformToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        meetingId: meetingMinutes._id,
        _id: myPerson._id,
        participantName: myPerson.name,
        x,
        y
      })
    })
    if (!res.ok) {
      // The service refused or failed: an empty body must not be passed on as a room token
      throw new Error(`Failed to get a room token: ${res.status}`)
    }
    return await res.text()
  }

  async getGuestToken (mm: MeetingMinutes): Promise<string> {
    const res = await fetch(concatLink(this.getLoveEndpoint(), '/guestToken'), {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + getPlatformToken(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ meetingId: mm._id })
    })

    if (!res.ok) {
      console.error('Failed to create guest token', { status: res.status })
      return ''
    }

    const data = await res.json()
    return data?.token ?? data
  }

  /** Create an invite for guests; the token is returned only here. */
  async createGuestInvite (
    meeting: Ref<MeetingMinutes>
  ): Promise<{ inviteId: Ref<MeetingGuestInvite>, token: string }> {
    return await this.post('/guestInvite/create', meeting)
  }

  async revokeGuestInvite (meeting: Ref<MeetingMinutes>, inviteId: Ref<MeetingGuestInvite>): Promise<void> {
    await this.post('/guestInvite/revoke', meeting, { inviteId })
  }

  async admitGuest (meeting: Ref<MeetingMinutes>, guestId: Ref<MeetingGuest>): Promise<void> {
    await this.post('/guest/admit', meeting, { guestId })
  }

  /** Admit everybody who waits, while there are free places. */
  async admitAllGuests (meeting: Ref<MeetingMinutes>): Promise<void> {
    await this.post('/guest/admit', meeting, { all: true })
  }

  async denyGuest (meeting: Ref<MeetingMinutes>, guestId: Ref<MeetingGuest>): Promise<void> {
    await this.post('/guest/deny', meeting, { guestId })
  }

  async muteGuest (
    meeting: Ref<MeetingMinutes>,
    guestId: Ref<MeetingGuest>,
    track: 'microphone' | 'camera'
  ): Promise<void> {
    await this.post('/guest/mute', meeting, { guestId, track })
  }

  async removeGuest (meeting: Ref<MeetingMinutes>, guestId: Ref<MeetingGuest>): Promise<void> {
    await this.post('/guest/remove', meeting, { guestId })
  }

  private async post (path: string, meetingId: Ref<MeetingMinutes>, body: Record<string, unknown> = {}): Promise<any> {
    const res = await fetch(concatLink(this.getLoveEndpoint(), path), {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + getPlatformToken(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ...body, meetingId })
    })
    const text = await res.text()
    let result: any
    try {
      result = text !== '' ? JSON.parse(text) : undefined
    } catch {
      result = undefined
    }
    if (!res.ok) {
      throw new LoveServiceError(res.status, typeof result?.error === 'string' ? result.error : undefined)
    }
    return result
  }
}
