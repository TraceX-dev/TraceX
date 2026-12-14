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
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, { type Doc, type TxCUD, type TxUpdateDoc } from '@hcengineering/core'
import process, { getToDoInputError, getToDoInputTransitions, type ProcessToDo } from '@hcengineering/process'
import type { GuestTxDecision, GuestTxValidatorControl } from '@hcengineering/server-core'

const INPUT = 'input'

function touchesInput (key: string): boolean {
  return key === INPUT || key.startsWith(`${INPUT}.`)
}

/**
 * Guest rule of the input submitted with a task completion (`ProcessToDo.input`).
 *
 * The rule only restricts: a valid input is left to the generic guest rules, which check that the task is
 * assigned to the guest, is still open and belongs to a card the guest can read. The input is rejected when
 * it is not a part of the completion or carries values the task and the transitions it can trigger do not ask for.
 */
export async function ValidateGuestTx (tx: TxCUD<Doc>, control: GuestTxValidatorControl): Promise<GuestTxDecision> {
  if (tx._class !== core.class.TxUpdateDoc) return undefined
  const updateTx = tx as TxUpdateDoc<ProcessToDo>
  const operations = updateTx.operations as Record<string, unknown>

  // The generic rejection log has no details, so the reason is reported here. Values are never logged.
  const deny = (reason: string, keys: string[] = []): GuestTxDecision => {
    control.ctx.warn('Guest task input rejected', { reason, keys, todo: updateTx.objectId })
    return 'deny'
  }

  let hasInput = false
  for (const [key, value] of Object.entries(operations)) {
    if (!key.startsWith('$')) {
      if (key !== INPUT && touchesInput(key)) return deny('partial-update', [key])
      if (key === INPUT) hasInput = true
      continue
    }
    // The input is set as a whole, operators can not be checked against the requested values.
    if (value !== null && typeof value === 'object' && Object.keys(value).some(touchesInput)) {
      return deny('operator-update', [key])
    }
  }
  if (!hasInput) return undefined
  if (operations.doneOn == null) return deny('not-a-completion')

  const todo = (await control.findAll(process.class.ProcessToDo, { _id: updateTx.objectId }, { limit: 1 }))[0]
  if (todo === undefined) return deny('task-not-found')
  const execution = (await control.findAll(process.class.Execution, { _id: todo.execution }, { limit: 1 }))[0]
  if (execution === undefined) return deny('execution-not-found')
  const transitions = getToDoInputTransitions(control.modelDb, execution, todo)
  const error = getToDoInputError(operations.input, todo, transitions)
  return error === undefined ? undefined : deny(error.reason, error.keys)
}
