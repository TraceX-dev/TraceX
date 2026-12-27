import { docGuestAccountUuid, readOnlyGuestAccountUuid, Ref, WorkspaceUuid } from '@hcengineering/core'
import { MeetingMinutes, ParticipantMetadata, RoomMetadata } from '@hcengineering/love'
import { Token } from '@hcengineering/server-token'
import { AccessToken } from 'livekit-server-sdk'
import config from './config'

/**
 * A token that does not belong to a workspace member: the shared read-only guest, the document guest,
 * and read-only or guest derivatives of a member token.
 */
export function isAnonymousToken (token: Token): boolean {
  return (
    token.account === readOnlyGuestAccountUuid ||
    token.account === docGuestAccountUuid ||
    token.extra?.readonly === 'true' ||
    token.extra?.guest === 'true'
  )
}

export function parseMetadata (metadata?: string | null): RoomMetadata {
  if (metadata === '' || metadata == null) return {}

  try {
    return JSON.parse(metadata) as RoomMetadata
  } catch (e) {
    return {}
  }
}

export function parseParticipantMetadata (metadata?: string | null): ParticipantMetadata {
  if (metadata === '' || metadata == null) return {}

  try {
    return JSON.parse(metadata) as ParticipantMetadata
  } catch (e) {
    return {}
  }
}

export function getRoomName (workspaceId: WorkspaceUuid, meetingId: Ref<MeetingMinutes>): string {
  return `${workspaceId}_${meetingId}`
}

export async function createToken (
  roomName: string,
  _id: string,
  participantName: string,
  metadata?: string
): Promise<string> {
  const at = new AccessToken(config.ApiKey, config.ApiSecret, {
    identity: _id,
    name: participantName,
    metadata,
    // token to expire after 10 minutes
    ttl: '10m'
  })
  at.addGrant({
    roomJoin: true,
    room: roomName
  })

  return await at.toJwt()
}
