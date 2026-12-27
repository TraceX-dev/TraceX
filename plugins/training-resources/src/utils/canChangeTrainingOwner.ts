//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canChangeTrainingOwner as canChangeTrainingOwnerAccess } from '@hcengineering/training-common'
import type { Training } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canChangeTrainingOwner (trainingObject: Training): boolean {
  return canChangeTrainingOwnerAccess(getTrainingAccess(), trainingObject)
}
