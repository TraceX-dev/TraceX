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
import { type QuestionContent } from '@hcengineering/training-common'
import { trainingTools } from '..'
import { trainingCreateTool } from '../training-create'
import { trainingQuestionCreateTool } from '../training-question-create'

const content: QuestionContent = { kind: 'single_choice', title: 'Choose', options: ['A', 'B'], correctIndex: 1 }

function ctxWithoutEmployee (): PlatformContext {
  const measure: Partial<PlatformContext['ctx']> = { warn: jest.fn() }
  const account = 'account-missing' as PlatformContext['token']['account']
  const token: Partial<PlatformContext['token']> = { account }
  const client: Partial<PlatformContext['client']> = {
    findOne: jest.fn(async () => undefined),
    apply: jest.fn()
  }
  const partial: Partial<PlatformContext> = {
    ctx: measure as PlatformContext['ctx'],
    token: token as PlatformContext['token'],
    client: client as PlatformContext['client']
  }
  return partial as PlatformContext
}

describe('training tool contracts', () => {
  it('registers only the 21 author/organizer tools and preserves annotations', () => {
    expect(trainingTools).toHaveLength(21)
    expect(new Set(trainingTools.map((t) => t.name)).size).toBe(21)
    for (const tool of trainingTools) {
      expect(tool.name).not.toMatch(/attempt|answer|submit|grade/)
      expect(tool.inputSchema).toHaveProperty('additionalProperties', false)
      expect(tool.annotations?.readOnlyHint).toBeDefined()
      expect(tool.title?.length).toBeGreaterThan(0)
      expect(tool.inputSchema).toHaveProperty('properties')
    }
    expect(
      trainingTools.find((tool) => tool.name === 'training_request_send_reminder')?.annotations?.idempotentHint
    ).toBe(false)
    expect(trainingTools.find((tool) => tool.name === 'training_results')?.annotations?.readOnlyHint).toBe(true)
  })

  it('uses real TypeBox validation for extra fields, numeric bounds and answer variants', async () => {
    const ctx = ctxWithoutEmployee()
    const extra = { title: 'X', state: 'released' }
    expect(await trainingCreateTool.execute(extra, ctx)).toMatchObject({
      ok: false,
      error: { code: 'input_format_error' }
    })
    expect(await trainingCreateTool.execute({ title: 'X', passingScore: 101 }, ctx)).toMatchObject({
      ok: false,
      error: { code: 'input_format_error' }
    })
    expect(
      await trainingQuestionCreateTool.execute(
        { trainingId: 'training-1', expectedModifiedOn: 10, content: { ...content, correctIndex: -1 } },
        ctx
      )
    ).toMatchObject({ ok: false, error: { code: 'input_format_error' } })
  })

  it('maps domain errors to tool result error codes', async () => {
    expect(await trainingCreateTool.execute({ title: 'New' }, ctxWithoutEmployee())).toMatchObject({
      ok: false,
      error: { code: 'forbidden' }
    })
  })
})
