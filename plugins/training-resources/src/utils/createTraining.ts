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

import { type Training } from '@hcengineering/training'
import { createTraining as createTrainingShared } from '@hcengineering/training-common'
import { type Doc, type Ref } from '@hcengineering/core'
import { getClient } from '@hcengineering/presentation'
import { navigate } from '@hcengineering/ui'
import { trainingRoute } from '../routing/routes/trainingRoute'
import { getTrainingAccess, getTrainingContext } from './training-access'

export type CreateTrainingData = Required<
  Omit<Training, keyof Doc | 'code' | 'state' | 'revision' | 'owner' | 'author'>
>

export async function createTraining (data: CreateTrainingData): Promise<Ref<Training>> {
  const client = getClient()
  const ops = client.apply()
  const id = await createTrainingShared(getTrainingContext(), getTrainingAccess(), ops, {
    title: data.title,
    description: data.description,
    passingScore: data.passingScore
  })
  await ops.commit()
  navigate(trainingRoute.build({ id, tab: null }))
  return id
}
