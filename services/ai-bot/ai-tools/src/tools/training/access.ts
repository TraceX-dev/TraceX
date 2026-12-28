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

import { type PlatformContext } from '@hcengineering/ai-core'
import contact, { type Employee } from '@hcengineering/contact'
import core, { type Permission, type Ref, type Role, type RolesAssignment, type TypedSpace } from '@hcengineering/core'
import setting from '@hcengineering/setting'
import training from '@hcengineering/training'
import { requireCondition, type TrainingAccess } from '@hcengineering/training-common'

export interface McpTrainingAccess extends TrainingAccess {
  space: TypedSpace
  roles: Role[]
  assignments: RolesAssignment
  permissionsDisabled: boolean
}

export async function getAccess (ctx: PlatformContext, spaceId = training.space.Trainings): Promise<McpTrainingAccess> {
  const employee = await ctx.client.findOne<Employee>(contact.mixin.Employee, { personUuid: ctx.token.account })
  requireCondition(employee !== undefined && Boolean(employee.active ?? true), 'An active employee account is required')
  const space = await ctx.client.findOne(core.class.TypedSpace, { _id: spaceId })
  requireCondition(space !== undefined, 'Training space not found', 'not_found')
  const type = ctx.model.findAllSync(core.class.SpaceType, { _id: space.type })[0]
  requireCondition(type !== undefined, 'Training space type not found', 'not_found')
  const assignments = ctx.hierarchy.as(space, type.targetClass) as unknown as RolesAssignment
  const roles = ctx.model.findAllSync(core.class.Role, { attachedTo: type._id })
  const permissions = new Set<Ref<Permission>>(
    roles.filter((r) => (assignments[r._id] ?? []).includes(ctx.token.account)).flatMap((r) => r.permissions)
  )
  const configuration = await ctx.client.findOne(core.class.Configuration, {
    _id: setting.ids.DisablePermissionsConfiguration
  })
  const permissionsDisabled = configuration?.enabled ?? false
  return {
    employee: employee._id,
    hasPermission: (permission) => permissionsDisabled || permissions.has(permission),
    roles,
    assignments,
    space,
    permissionsDisabled
  }
}
