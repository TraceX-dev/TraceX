//
// Copyright © 2026 TraceX SAS.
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

import core, { type Ref, type Role, type RolesAssignment, type TypedSpace } from '@hcengineering/core'
import { checkMyPermission, permissionsStore } from '@hcengineering/contact-resources'
import { getClient } from '@hcengineering/presentation'
import { TrainingError, type TrainingAccess, type TrainingContext } from '@hcengineering/training-common'
import { get } from 'svelte/store'
import { getCurrentEmployeeRef } from './getCurrentEmployeeRef'

export function getTrainingAccess (): TrainingAccess {
  return {
    employee: getCurrentEmployeeRef(),
    hasPermission: (permission, space) => checkMyPermission(permission, space, get(permissionsStore))
  }
}

export function getTrainingContext (): TrainingContext {
  const client = getClient()
  return {
    client,
    hierarchy: client.getHierarchy(),
    model: client.getModel()
  }
}

export async function getTrainingAccessForSpace (spaceId: Ref<TypedSpace>): Promise<TrainingAccess> {
  const access = getTrainingAccess()
  const client = getClient()
  const space = await client.findOne(core.class.TypedSpace, { _id: spaceId })
  if (space === undefined) throw new TrainingError(`Space #${spaceId} not found`, 'not_found')
  const type = client.getModel().findAllSync(core.class.SpaceType, { _id: space.type })[0]
  const roles: Role[] =
    type === undefined ? [] : client.getModel().findAllSync(core.class.Role, { attachedTo: type._id })
  const assignments: RolesAssignment =
    type === undefined ? {} : (client.getHierarchy().as(space, type.targetClass) as unknown as RolesAssignment)
  return {
    ...access,
    roles,
    assignments
  }
}
