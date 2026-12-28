//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canViewTrainingRequest as canViewTrainingRequestAccess } from '@hcengineering/training-common'
import type { TrainingRequest } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canViewTrainingRequest (object: TrainingRequest): boolean {
  const access = getTrainingAccess()
  return (
    canViewTrainingRequestAccess(access, object) ||
    (object.trainees.includes(access.employee) && object.canceledOn === null)
  )
}
