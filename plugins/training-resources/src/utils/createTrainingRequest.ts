//
// Copyright © 2026 TraceX SAS.
// Copyright @ 2024 Hardcore Engineering Inc.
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

import { type Training, type TrainingRequest } from '@hcengineering/training'
import { createTrainingRequest as createTrainingRequestShared } from '@hcengineering/training-common'
import { type AttachedData, type Ref, type Role } from '@hcengineering/core'
import { getClient } from '@hcengineering/presentation'
import { navigate } from '@hcengineering/ui'
import { trainingRequestRoute } from '../routing/routes/trainingRequestRoute'
import { getTrainingAccessForSpace, getTrainingContext } from './training-access'

export type CreateTrainingRequestData = Required<
  Omit<AttachedData<TrainingRequest>, 'owner' | 'attempts' | 'canceledOn' | 'canceledBy'> & { roles: Array<Ref<Role>> }
>

export async function createTrainingRequest (
  parent: Training,
  data: CreateTrainingRequestData
): Promise<Ref<TrainingRequest>> {
  const client = getClient()
  const ops = client.apply()
  const access = await getTrainingAccessForSpace(parent.space)
  const id = await createTrainingRequestShared(getTrainingContext(), ops, access, parent, {
    traineeIds: data.trainees,
    roleIds: data.roles,
    dueDate: data.dueDate,
    maxAttempts: data.maxAttempts
  })
  await ops.commit()
  navigate(trainingRequestRoute.build({ id, tab: null }))
  return id
}
