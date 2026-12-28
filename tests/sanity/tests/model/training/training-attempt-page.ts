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

import { expect, type Locator, type Page } from '@playwright/test'
import { PlatformURI, PlatformWs } from '../../utils'

export class TrainingAttemptPage {
  readonly page: Page

  constructor (page: Page) {
    this.page = page
  }

  trainingAppUrl = (path: string): string => `${PlatformURI}/workbench/${PlatformWs}/training/${path}`

  incomingRequestRow = (trainingTitle: string): Locator =>
    this.page.locator('.antiTable-body__row').filter({ hasText: trainingTitle })
  takeTrainingButton = (): Locator => this.page.getByTestId('training-take')
  retryButton = (): Locator => this.page.getByTestId('training-retry')
  openAttemptButton = (): Locator => this.page.getByTestId('training-open-attempt')
  questionItem = (index: number): Locator => this.page.getByTestId(`question-item-${index}`)
  submitButton = (): Locator => this.page.getByTestId('training-attempt-submit')
  attemptScore = (): Locator => this.page.getByTestId('training-attempt-score')
  attemptState = (): Locator => this.page.getByTestId('training-attempt-state')

  async openIncomingRequest (trainingTitle: string): Promise<void> {
    await (await this.page.goto(this.trainingAppUrl('my-requests')))?.finished()
    const row = this.incomingRequestRow(trainingTitle)
    await expect(row).toBeVisible()
    await row.getByRole('link').first().click()
    await expect(this.page.getByTestId('training-panel-title')).toBeVisible()
  }

  async takeTraining (): Promise<string> {
    await expect(this.takeTrainingButton()).toBeVisible()
    await this.takeTrainingButton().click()
    await this.page.waitForURL((url) => /\/training\/attempts\/[^/?#]+/.test(url.pathname))
    await expect(this.questionItem(0)).toBeVisible()
    const match = /\/training\/attempts\/([^/?#]+)/.exec(new URL(this.page.url()).pathname)
    if (match === null) {
      throw new Error(`Expected attempt id in ${this.page.url()}`)
    }
    return decodeURIComponent(match[1])
  }

  async answerSingleChoice (questionIndex: number, optionIndex: number): Promise<void> {
    const radio = this.questionItem(questionIndex)
      .getByTestId(`single-choice-answer-${optionIndex}`)
      .locator('.antiRadio')
    await radio.click()
    await expect(radio).toHaveClass(/checked/)
  }

  async answerMultipleChoice (questionIndex: number, optionIndices: number[]): Promise<void> {
    for (let index = 0; index < optionIndices.length; index++) {
      const checkbox = this.questionItem(questionIndex)
        .getByTestId(`multiple-choice-answer-${optionIndices[index]}`)
        .locator('label')
      await checkbox.click()
      await expect(checkbox).toHaveClass(/checked/)
      if (index < optionIndices.length - 1) {
        await this.page.waitForTimeout(250)
      }
    }
  }

  async reorderOrdering (questionIndex: number, fromIndex: number, toIndex: number): Promise<void> {
    const question = this.questionItem(questionIndex)
    const source = question.getByTestId(`option-${fromIndex}`).locator('.handle')
    const target = question.getByTestId(`option-${toIndex}`)
    await source.dragTo(target)
  }

  async expectOrderingOrder (questionIndex: number, labels: string[]): Promise<void> {
    const question = this.questionItem(questionIndex)
    for (let index = 0; index < labels.length; index++) {
      await expect(question.getByTestId(`option-${index}`)).toContainText(labels[index])
    }
  }

  async submitAttempt (): Promise<void> {
    await expect(this.submitButton()).toBeVisible()
    await this.submitButton().click()
  }

  async expectAttemptResult (passed: boolean, passedCount: number, total: number, score: number): Promise<void> {
    const scoreBanner = this.attemptScore()
    await expect(scoreBanner).toBeVisible()
    await expect(scoreBanner).toHaveClass(passed ? /passed/ : /failed/)
    await expect(scoreBanner).toContainText(`${passedCount}/${total}`)
    await expect(scoreBanner).toContainText(`${score}%`)
    await expect(this.attemptState()).toContainText(passed ? 'Passed' : 'Failed')
    await expect(this.submitButton()).toHaveCount(0)
  }

  async expectTerminalFailedRequest (trainingTitle: string): Promise<void> {
    await this.openIncomingRequest(trainingTitle)
    await expect(this.takeTrainingButton()).toHaveCount(0)
    await expect(this.retryButton()).toHaveCount(0)
    await expect(this.openAttemptButton()).toBeVisible()
  }
}
