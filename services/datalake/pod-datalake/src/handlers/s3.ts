//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { Analytics } from '@hcengineering/analytics'
import { MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { type Request, type Response } from 'express'

import { type Datalake, type Location, isLocation } from '../datalake'

/**
 * Resolves optional storage location requested by the client.
 * Returns `null` and sends 400 response when the location is unknown or has no configured bucket.
 */
function resolveLocation (value: unknown, res: Response, datalake: Datalake): Location | undefined | null {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (!isLocation(value) || !datalake.supportsLocation(value)) {
    res.status(400).send('unsupported location')
    return null
  }
  return value
}

export async function handleS3CreateBlobParams (
  ctx: MeasureContext,
  req: Request,
  res: Response,
  datalake: Datalake
): Promise<void> {
  const workspace = req.params.workspace as WorkspaceUuid
  const requestedLocation = resolveLocation(req.query.location, res, datalake)
  if (requestedLocation === null) {
    return
  }

  const { location, bucket } = await datalake.selectStorage(ctx, workspace, requestedLocation)
  res.status(200).json({ location, bucket: bucket.bucket })
}

export async function handleS3CreateBlob (
  ctx: MeasureContext,
  req: Request,
  res: Response,
  datalake: Datalake
): Promise<void> {
  const { name } = req.params
  const workspace = req.params.workspace as WorkspaceUuid
  const filename = req.body.filename as string
  if (filename == null) {
    res.status(400).send('missing filename')
    return
  }

  const location = resolveLocation(req.body.location, res, datalake)
  if (location === null) {
    return
  }

  try {
    const head = await datalake.create(ctx, workspace, name, filename, location)
    if (head === null) {
      ctx.warn('blob file not found in storage', { workspace, name, filename, location })
      res.status(404).send('file not found')
      return
    }
    res.status(200).send()
  } catch (err: any) {
    Analytics.handleError(err)
    const error = err instanceof Error ? err.message : String(err)
    ctx.error('failed to create blob', { workspace, name, error })
    res.status(500).send()
  }
}
