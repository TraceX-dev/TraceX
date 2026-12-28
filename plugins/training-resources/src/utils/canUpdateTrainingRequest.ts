//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canUpdateTrainingRequest as canUpdateTrainingRequestAccess } from '@hcengineering/training-common'
import type { TrainingRequest } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canUpdateTrainingRequest (request: TrainingRequest): boolean {
  return canUpdateTrainingRequestAccess(getTrainingAccess(), request)
}
