//
// Copyright @ 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//

import { canCreateTrainingRequest as canCreateTrainingRequestAccess } from '@hcengineering/training-common'
import { type Training } from '@hcengineering/training'
import { getTrainingAccess } from './training-access'

export function canCreateTrainingRequest (parent: Training): boolean {
  return canCreateTrainingRequestAccess(getTrainingAccess(), parent)
}
