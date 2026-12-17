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

import { createHash } from 'node:crypto'
import type { Blob, MeasureContext, Ref } from '@hcengineering/core'
import type { JsonSchemaType } from '@modelcontextprotocol/server'
import type { WorkspaceConnection } from '../../workspace'
import { CardTypeError } from './type-access'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
const MAX_IMAGE_BYTES = 512 * 1024
type IconImageType = (typeof IMAGE_TYPES)[number]
export type CardIconInput = { emoji: string } | { blobId: string } | { contentType: IconImageType, base64: string }

export const cardIconSchema: JsonSchemaType = {
  oneOf: [
    {
      type: 'object',
      properties: { emoji: { type: 'string', minLength: 1, maxLength: 32 } },
      required: ['emoji'],
      additionalProperties: false
    },
    {
      type: 'object',
      properties: { blobId: { type: 'string', pattern: '^[A-Za-z0-9_-]+$', maxLength: 128 } },
      required: ['blobId'],
      additionalProperties: false
    },
    {
      type: 'object',
      properties: {
        contentType: { enum: IMAGE_TYPES },
        base64: { type: 'string', pattern: '^[A-Za-z0-9+/]+={0,2}$', maxLength: 4 * Math.ceil(MAX_IMAGE_BYTES / 3) }
      },
      required: ['contentType', 'base64'],
      additionalProperties: false
    }
  ]
}

function imageMatchesType (image: Buffer, type: IconImageType): boolean {
  switch (type) {
    case 'image/png':
      return image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    case 'image/jpeg':
      return image.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    case 'image/webp':
      return image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP'
  }
}

function validateImage (image: Buffer, contentType: IconImageType): Buffer {
  if (image.length > MAX_IMAGE_BYTES || !imageMatchesType(image, contentType)) {
    throw new CardTypeError('invalid_card_type_icon', 'Use a PNG, JPEG or WebP image of at most 512 KiB.')
  }
  return image
}

function emojiCodePoints (value: string): number[] {
  const emoji = value.trim()
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji)) {
    throw new CardTypeError('invalid_card_type_icon', 'Provide a Unicode emoji.')
  }
  return Array.from(emoji, (part) => part.codePointAt(0) ?? 0)
}

/** Stores live images as blobs and embeds draft images so the package can be moved between workspaces. */
export async function resolveCardIcon (
  connection: WorkspaceConnection,
  ctx: MeasureContext,
  icon: CardIconInput,
  portable = false
): Promise<number[] | string> {
  if ('emoji' in icon) return emojiCodePoints(icon.emoji)

  const { storage, workspaceIds = { uuid: connection.workspace, url: connection.workspaceUrl } } = connection
  if ('blobId' in icon) {
    const blob = await storage.stat(ctx, workspaceIds, icon.blobId)
    const type = IMAGE_TYPES.find((type) => type === blob?.contentType)
    if (blob === undefined || type === undefined) {
      throw new CardTypeError('invalid_card_type_icon', 'Provide a PNG, JPEG or WebP blob ID in this workspace.')
    }
    if (!portable) return blob._id
    if (blob.size > MAX_IMAGE_BYTES) {
      throw new CardTypeError('invalid_card_type_icon', 'Use an image blob of at most 512 KiB.')
    }
    const chunks = await storage.read(ctx, workspaceIds, blob._id)
    const image = validateImage(Buffer.concat(chunks), type)
    return `data:${type};base64,${image.toString('base64')}`
  }

  const image = validateImage(Buffer.from(icon.base64, 'base64'), icon.contentType)
  if (portable) return `data:${icon.contentType};base64,${image.toString('base64')}`

  // Reuse uploads when assigning one image to several live types or retrying an edit.
  const blobId = ('card-type-icon-' + createHash('sha256').update(image).digest('hex')) as Ref<Blob>
  const existing = await storage.stat(ctx, workspaceIds, blobId)
  if (existing === undefined) {
    await storage.put(ctx, workspaceIds, blobId, image, icon.contentType, image.length)
  } else if (existing.contentType !== icon.contentType) {
    throw new CardTypeError('invalid_card_type_icon', 'The stored image has a different content type.')
  }
  return blobId
}
