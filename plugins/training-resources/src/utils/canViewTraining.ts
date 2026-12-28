//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canViewTraining as canViewTrainingAccess } from '@hcengineering/training-common'
import type { Training } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canViewTraining (object: Training): boolean {
  return canViewTrainingAccess(getTrainingAccess(), object)
}
