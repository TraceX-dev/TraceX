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

import core, { type Ref, type TypedSpace } from '@hcengineering/core'
import { expect, type PlaywrightWorkerArgs } from '@playwright/test'
import { WorkspaceRestClient } from '../../API/WorkspaceRestClient'
import { PlatformUser, PlatformUserSecond, PlatformWs } from '../../utils'

const WORKSPACE_USER_PASSWORD = '1234'
const TRAINING_SPACE_ID = 'training:space:Trainings' as Ref<TypedSpace>

export async function ensureTrainingSpaceMembers (playwright: PlaywrightWorkerArgs['playwright']): Promise<void> {
  const request = await playwright.request.newContext()
  try {
    const author = await WorkspaceRestClient.connect(request, PlatformUser, WORKSPACE_USER_PASSWORD, PlatformWs)
    const trainee = await WorkspaceRestClient.connect(request, PlatformUserSecond, WORKSPACE_USER_PASSWORD, PlatformWs)
    const accounts = [author.account.uuid, trainee.account.uuid]

    const space = await author.findOne(core.class.TypedSpace, { _id: TRAINING_SPACE_ID })
    expect(space, 'Training space should exist').toBeDefined()
    const directMembers = space?.directMembers ?? space?.members ?? []
    const missing = accounts.filter((account) => !directMembers.includes(account))
    if (missing.length > 0) {
      const tx = author.factory.createTxUpdateDoc<TypedSpace>(
        core.class.TypedSpace,
        core.space.Space,
        TRAINING_SPACE_ID,
        { directMembers: [...directMembers, ...missing] }
      )
      expect(await author.tx(tx), 'Add users to the Training space').toMatchObject({ ok: true })
    }

    await expect
      .poll(async () => {
        const current = await author.findOne(core.class.TypedSpace, { _id: TRAINING_SPACE_ID })
        return accounts.every((account) => current?.members.includes(account) === true)
      })
      .toBe(true)
  } finally {
    await request.dispose()
  }
}
