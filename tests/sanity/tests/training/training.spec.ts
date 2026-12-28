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

import { expect, test } from '@playwright/test'
import { TrainingAttemptPage } from '../model/training/training-attempt-page'
import { ensureTrainingSpaceMembers } from '../model/training/training-fixtures'
import { TrainingPage } from '../model/training/training-page'
import { TrainingSettingsPage } from '../model/training/training-settings-page'
import { generateId, getSecondPage, PlatformSetting } from '../utils'

const AUTHOR_NAME = 'Appleseed John'
const TRAINEE_NAME = 'Dirak Kainin'

interface TrainingScenarioData {
  draftTitle: string
  title: string
  description: string
  questionTitles: [string, string, string]
  singleOptions: [string, string, string]
  multipleOptions: [string, string, string]
  orderingOptions: [string, string, string]
}

function createScenarioData (): TrainingScenarioData {
  const suffix = generateId(6)
  return {
    draftTitle: `Draft training ${suffix}`,
    title: `Training ${suffix}`,
    description: `Training description ${suffix}`,
    questionTitles: [`Single question ${suffix}`, `Multiple question ${suffix}`, `Ordering question ${suffix}`],
    singleOptions: [`Single A ${suffix}`, `Single B ${suffix}`, `Single C ${suffix}`],
    multipleOptions: [`Multiple A ${suffix}`, `Multiple B ${suffix}`, `Multiple C ${suffix}`],
    orderingOptions: [`Ordering A ${suffix}`, `Ordering B ${suffix}`, `Ordering C ${suffix}`]
  }
}

async function createPublishedTraining (
  trainingPage: TrainingPage,
  data: TrainingScenarioData
): Promise<{
  trainingId: string
  trainingCode: string
}> {
  const trainingId = await trainingPage.createTraining(data.draftTitle)
  await trainingPage.editOverview(data.title, data.description)
  await trainingPage.openQuestionsTab()
  await trainingPage.addSingleChoiceQuestion(0, data.questionTitles[0], data.singleOptions, 1)
  await trainingPage.addMultipleChoiceQuestion(1, data.questionTitles[1], data.multipleOptions, [0, 2])
  await trainingPage.addOrderingQuestion(2, data.questionTitles[2], data.orderingOptions, [1, 3, 2])
  const trainingCode = await trainingPage.getTrainingCode()
  await trainingPage.releaseTraining()
  return { trainingId, trainingCode }
}

test.use({
  storageState: PlatformSetting
})

test.describe('Training flow', () => {
  test.beforeAll(async ({ browser, playwright }) => {
    await ensureTrainingSpaceMembers(playwright)
    const context = await browser.newContext({ storageState: PlatformSetting })
    const page = await context.newPage()
    try {
      const settingsPage = new TrainingSettingsPage(page)
      await settingsPage.openTrainingsSettings()
      await settingsPage.ensureRoleMember('QARA', AUTHOR_NAME)
    } finally {
      await context.close()
    }
  })

  test('Author publishes training and trainee passes attempt', async ({ page, browser }) => {
    test.setTimeout(180_000)
    const data = createScenarioData()
    const trainingPage = new TrainingPage(page)
    const { page: traineePage, context: traineeContext } = await getSecondPage(browser)
    let requestId: string | undefined

    try {
      let trainingId = ''
      let trainingCode = ''

      await test.step('Author creates, edits and publishes training', async () => {
        const created = await createPublishedTraining(trainingPage, data)
        trainingId = created.trainingId
        trainingCode = created.trainingCode
      })

      await test.step('Author assigns training to trainee', async () => {
        requestId = await trainingPage.assignTraining(TRAINEE_NAME)
      })

      const attemptPage = new TrainingAttemptPage(traineePage)

      await test.step('Trainee opens the incoming request and takes training', async () => {
        await attemptPage.openIncomingRequest(data.title)
        await attemptPage.takeTraining()
      })

      await test.step('Trainee answers all question types correctly and submits attempt', async () => {
        await attemptPage.answerSingleChoice(0, 1)
        await attemptPage.answerMultipleChoice(1, [0, 2])
        await attemptPage.reorderOrdering(2, 2, 1)
        await attemptPage.expectOrderingOrder(2, [
          data.orderingOptions[0],
          data.orderingOptions[2],
          data.orderingOptions[1]
        ])
        await traineePage.waitForTimeout(300)
        await attemptPage.submitAttempt()
        await attemptPage.expectAttemptResult(true, 3, 3, 100)
        await expect(attemptPage.retryButton()).toHaveCount(0)
      })

      await test.step('Author sees passed result in trainees results', async () => {
        await trainingPage.openTraineesResults(trainingId)
        await trainingPage.expectTraineeResult(trainingCode, TRAINEE_NAME, 'Passed', 3, 3, 100)
      })
    } finally {
      if (requestId !== undefined) {
        await trainingPage.cancelRequest(requestId).catch(() => undefined)
      }
      await traineePage.close()
      await traineeContext.close()
    }
  })

  test('Trainee fails attempt when max attempts is exhausted', async ({ page, browser }) => {
    test.setTimeout(180_000)
    const data = createScenarioData()
    const trainingPage = new TrainingPage(page)
    const { page: traineePage, context: traineeContext } = await getSecondPage(browser)
    let requestId: string | undefined

    try {
      let trainingId = ''
      let trainingCode = ''

      await test.step('Author creates, edits and publishes training', async () => {
        const created = await createPublishedTraining(trainingPage, data)
        trainingId = created.trainingId
        trainingCode = created.trainingCode
      })

      await test.step('Author assigns training with a single attempt', async () => {
        requestId = await trainingPage.assignTraining(TRAINEE_NAME, 1)
      })

      const attemptPage = new TrainingAttemptPage(traineePage)

      await test.step('Trainee opens the incoming request and takes training', async () => {
        await attemptPage.openIncomingRequest(data.title)
        await attemptPage.takeTraining()
      })

      await test.step('Trainee answers incorrectly and submits attempt', async () => {
        await attemptPage.answerSingleChoice(0, 0)
        await attemptPage.answerMultipleChoice(1, [1])
        await attemptPage.expectOrderingOrder(2, data.orderingOptions)
        await traineePage.waitForTimeout(300)
        await attemptPage.submitAttempt()
        await attemptPage.expectAttemptResult(false, 0, 3, 0)
        await attemptPage.expectTerminalFailedRequest(data.title)
      })

      await test.step('Author sees failed result in trainees results', async () => {
        await trainingPage.openTraineesResults(trainingId)
        await trainingPage.expectTraineeResult(trainingCode, TRAINEE_NAME, 'Failed', 0, 3, 0)
      })
    } finally {
      if (requestId !== undefined) {
        await trainingPage.cancelRequest(requestId).catch(() => undefined)
      }
      await traineePage.close()
      await traineeContext.close()
    }
  })
})
