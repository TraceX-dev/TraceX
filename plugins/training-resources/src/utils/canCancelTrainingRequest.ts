//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canCancelTrainingRequest as canCancelTrainingRequestAccess } from '@hcengineering/training-common'
import type { TrainingRequest } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canCancelTrainingRequest (object: TrainingRequest): boolean {
  return canCancelTrainingRequestAccess(getTrainingAccess(), object)
}
