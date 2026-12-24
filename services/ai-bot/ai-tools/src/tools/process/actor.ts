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
import core, {
  AccountRole,
  isModulePermissionGranted,
  type ModulePermissionGroup,
  type Permission,
  type Ref,
  roleOrder
} from '@hcengineering/core'
import type { ProcessPlannerContext } from './input-planner'

const guestParticipatePermission = 'process:permission:GuestParticipate' as Ref<Permission>

export interface ProcessActor {
  employee: Employee
  role: AccountRole
  isGuest: boolean
  canParticipate: boolean
}

export async function resolveProcessActor (toolCtx: PlatformContext): Promise<ProcessActor | undefined> {
  const employee = await toolCtx.client.findOne<Employee>(contact.mixin.Employee, {
    personUuid: toolCtx.token.account
  })
  if (employee === undefined) return undefined
  const role: AccountRole = toolCtx.role ?? (employee.role === 'GUEST' ? AccountRole.Guest : AccountRole.User)
  const isGuest = !(roleOrder[role] >= roleOrder[AccountRole.User])
  let canParticipate = !isGuest
  if (isGuest && role === AccountRole.Guest) {
    const groups = await toolCtx.client.findAll<ModulePermissionGroup>(core.class.ModulePermissionGroup, {})
    canParticipate = isModulePermissionGranted(groups, AccountRole.Guest, guestParticipatePermission)
  }
  return { employee, role, isGuest, canParticipate }
}

export function createPlannerContext (toolCtx: PlatformContext, actor: ProcessActor): ProcessPlannerContext {
  return {
    client: toolCtx.client,
    hierarchy: toolCtx.hierarchy,
    model: toolCtx.model,
    user: toolCtx.client.user
  }
}
