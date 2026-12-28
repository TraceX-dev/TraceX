//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canChangeTrainingRequestOwner as canChangeTrainingRequestOwnerAccess } from '@hcengineering/training-common'
import type { TrainingRequest } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canChangeTrainingRequestOwner (request: TrainingRequest): boolean {
  return canChangeTrainingRequestOwnerAccess(getTrainingAccess(), request)
}
