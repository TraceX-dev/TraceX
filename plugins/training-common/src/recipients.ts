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

import contact, { type Employee } from '@hcengineering/contact'
import { type Ref } from '@hcengineering/core'
import { requireCondition } from './error'
import { type TrainingAccess, type TrainingContext } from './context'

export async function resolveRecipients (
  ctx: TrainingContext,
  access: TrainingAccess,
  employeeIds: string[],
  roleIds: string[] = []
): Promise<Array<Ref<Employee>>> {
  const ids = new Set(employeeIds)
  const accounts = new Set<string>()
  if (roleIds.length > 0) {
    requireCondition(
      access.roles !== undefined && access.assignments !== undefined,
      'Role assignments are unavailable',
      'invalid_recipient'
    )
    for (const id of roleIds) {
      const role = access.roles.find((r) => r._id === id)
      requireCondition(role !== undefined, `Role not found in training space: ${id}`, 'invalid_recipient')
      for (const account of access.assignments[role._id] ?? []) accounts.add(account)
    }
  }
  if (accounts.size > 0) {
    const employees = await ctx.client.findAll<Employee>(contact.mixin.Employee, { active: true })
    for (const employee of employees) {
      if (employee.personUuid !== undefined && accounts.has(employee.personUuid)) ids.add(employee._id)
    }
  }
  if (ids.size === 0) return []
  const refs = [...ids] as Array<Ref<Employee>>
  const employees = await ctx.client.findAll<Employee>(contact.mixin.Employee, { _id: { $in: refs }, active: true })
  requireCondition(
    employees.length === ids.size,
    'Every recipient must be an existing active employee',
    'invalid_recipient'
  )
  return refs
}

export function parseDueDate (date: string | null): number | null {
  if (date === null) return null
  requireCondition(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(date),
    'Due date must be an ISO date-time with a timezone',
    'invalid_due_date'
  )
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  requireCondition(
    month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= new Date(Date.UTC(year, month, 0)).getUTCDate() &&
      Number(date.slice(11, 13)) < 24,
    'Due date must be a valid calendar date and time',
    'invalid_due_date'
  )
  const timestamp = Date.parse(date)
  requireCondition(
    Number.isFinite(timestamp) && timestamp > Date.now(),
    'Due date must be in the future',
    'invalid_due_date'
  )
  return timestamp
}

export function normalizeDueDate (value: string | number | null | undefined): number | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return parseDueDate(value)
  requireCondition(Number.isFinite(value) && value > Date.now(), 'Due date must be in the future', 'invalid_due_date')
  return value
}
