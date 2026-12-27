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

export class TrainingPage {
  readonly page: Page

  constructor (page: Page) {
    this.page = page
  }

  trainingAppUrl = (path: string): string => `${PlatformURI}/workbench/${PlatformWs}/training/${path}`

  createTrainingButton = (): Locator => this.page.getByRole('button', { name: 'Training', exact: true })
  createTrainingForm = (): Locator =>
    this.page.locator('form').filter({ has: this.page.getByTestId('training-create-title') })
  createTitleInput = (): Locator => this.page.getByTestId('training-create-title').locator('input')
  createSubmitButton = (): Locator => this.createTrainingForm().getByRole('button', { name: 'Create', exact: true })

  panelTitle = (): Locator => this.page.getByTestId('training-panel-title')
  trainingCode = (): Locator => this.panelTitle().getByTestId('training-code')
  trainingState = (): Locator => this.page.getByTestId('training-state')
  overviewTitle = (): Locator => this.page.getByTestId('training-overview-title')
  overviewTitleInput = (): Locator => this.overviewTitle().locator('input')
  overviewDescription = (): Locator => this.page.getByTestId('training-overview-description')
  overviewDescriptionEditor = (): Locator => this.overviewDescription().locator('.tiptap').first()

  questionsTab = (): Locator => this.page.getByTestId('tab-questions')
  resultsTab = (): Locator => this.page.getByTestId('tab-trainees-results')
  addQuestionEmptyButton = (): Locator => this.page.getByTestId('questions-add-empty')
  questionDivider = (index: number): Locator => this.page.getByTestId(`questions-divider-${index}`)
  questionItem = (index: number): Locator => this.page.getByTestId(`question-item-${index}`)
  questionTitleInput = (index: number): Locator =>
    this.questionItem(index).getByTestId('question-title').locator('input')
  optionInput = (questionIndex: number, optionIndex: number): Locator =>
    this.questionItem(questionIndex).getByTestId(`option-${optionIndex}`).locator('input.antiEditBoxInput')
  appendOptionInput = (questionIndex: number): Locator =>
    this.questionItem(questionIndex).getByTestId('option-append').locator('input.antiEditBoxInput')

  releaseButton = (): Locator => this.page.getByTestId('training-release')
  assignButton = (): Locator => this.page.getByTestId('training-assign')
  requestCreator = (): Locator => this.page.getByTestId('training-request-creator')
  requestForm = (): Locator =>
    this.page.locator('form').filter({ has: this.page.getByTestId('training-request-creator') })
  requestFieldButton = (label: string): Locator =>
    this.requestCreator()
      .locator('.labelOnPanel', { hasText: label })
      .locator('xpath=following-sibling::div[1]')
      .locator('button')
  requestTraineesButton = (): Locator => this.requestFieldButton('Trainees')
  requestMaxAttemptsButton = (): Locator => this.requestFieldButton('Max Attempts')
  requestSubmitButton = (): Locator => this.requestForm().getByRole('button', { name: 'Assign request', exact: true })
  requestMoreButton = (): Locator => this.page.getByTestId('training-request-more')
  requestState = (): Locator => this.page.getByTestId('training-request-state')

  popup = (): Locator => this.page.locator('.selectPopup').last()
  popupInput = (): Locator => this.popup().locator('input').first()

  async createTraining (title: string): Promise<string> {
    await (await this.page.goto(this.trainingAppUrl('my-trainings')))?.finished()
    await expect(this.createTrainingButton()).toBeVisible()
    await this.createTrainingButton().click()
    await expect(this.createTitleInput()).toBeVisible()
    await this.createTitleInput().fill(title)
    await expect(this.createSubmitButton()).toBeEnabled()
    await this.createSubmitButton().click()
    await expect(this.createTitleInput()).toBeHidden()
    await this.page.waitForURL((url) => /\/training\/trainings\/[^/?#]+/.test(url.pathname))
    await expect(this.panelTitle()).toBeVisible()
    return this.getIdFromUrl(/\/training\/trainings\/([^/?#]+)/)
  }

  async editOverview (title: string, description?: string): Promise<void> {
    const titleInput = this.overviewTitleInput()
    await expect(titleInput).toBeVisible()
    await titleInput.fill(title)
    await titleInput.press('Tab')
    await expect(titleInput).toHaveValue(title)
    await expect(this.panelTitle()).toContainText(title)

    if (description !== undefined) {
      const editor = this.overviewDescriptionEditor()
      await expect(editor).toHaveAttribute('contenteditable', 'true')
      await editor.fill(description)
      await editor.blur()
      await expect(editor).toContainText(description)
    }
  }

  async openQuestionsTab (): Promise<void> {
    await expect(this.questionsTab()).toBeVisible()
    await this.questionsTab().click()
    await expect(this.questionsTab()).toHaveClass(/selected/)
  }

  async addSingleChoiceQuestion (
    questionIndex: number,
    title: string,
    options: [string, string, string],
    correctIndex: number
  ): Promise<void> {
    await this.startQuestion(questionIndex, 'Single selection')
    await this.fillQuestion(questionIndex, title, options)

    const correct = this.questionItem(questionIndex)
      .getByTestId(`single-choice-correct-${correctIndex}`)
      .locator('.antiRadio')
    await correct.click()
    await expect(correct).toHaveClass(/checked/)
  }

  async addMultipleChoiceQuestion (
    questionIndex: number,
    title: string,
    options: [string, string, string],
    correctIndices: number[]
  ): Promise<void> {
    await this.startQuestion(questionIndex, 'Multiple selection')
    await this.fillQuestion(questionIndex, title, options)

    for (let optionIndex = 0; optionIndex < options.length; optionIndex++) {
      const correct = this.questionItem(questionIndex)
        .getByTestId(`multiple-choice-correct-${optionIndex}`)
        .locator('label')
      const isChecked = ((await correct.getAttribute('class')) ?? '').includes('checked')
      const shouldBeChecked = correctIndices.includes(optionIndex)
      if (isChecked !== shouldBeChecked) {
        await correct.click()
      }
      if (shouldBeChecked) {
        await expect(correct).toHaveClass(/checked/)
      }
    }
  }

  async addOrderingQuestion (
    questionIndex: number,
    title: string,
    options: [string, string, string],
    correctPositions: [number, number, number]
  ): Promise<void> {
    await this.startQuestion(questionIndex, 'Ordering')
    await this.fillQuestion(questionIndex, title, options)

    const currentPositions = correctPositions.map((_, index) => index + 1)
    for (let optionIndex = 0; optionIndex < correctPositions.length; optionIndex++) {
      const targetPosition = correctPositions[optionIndex]
      if (currentPositions[optionIndex] === targetPosition) {
        continue
      }

      await this.questionItem(questionIndex).getByTestId(`ordering-correct-position-${optionIndex}`).click()
      await this.popup()
        .getByRole('button', { name: String(targetPosition), exact: true })
        .click()
      const swapIndex = currentPositions.indexOf(targetPosition)
      const previousPosition = currentPositions[optionIndex]
      currentPositions[optionIndex] = targetPosition
      currentPositions[swapIndex] = previousPosition
    }

    for (let optionIndex = 0; optionIndex < correctPositions.length; optionIndex++) {
      await expect(this.questionItem(questionIndex).getByTestId(`ordering-correct-position-${optionIndex}`)).toHaveText(
        String(correctPositions[optionIndex])
      )
    }
  }

  async getTrainingCode (): Promise<string> {
    await expect(this.trainingCode()).toBeVisible()
    return ((await this.trainingCode().textContent()) ?? '').trim()
  }

  async releaseTraining (): Promise<void> {
    await expect(this.releaseButton()).toBeVisible()
    await this.releaseButton().click()
    await expect(this.releaseButton()).toHaveCount(0)
    await expect(this.trainingState()).toContainText('Released')
    await expect(this.assignButton()).toBeVisible()
  }

  async assignTraining (traineeName: string, maxAttempts?: number): Promise<string> {
    await this.assignButton().click()
    await expect(this.requestCreator()).toBeVisible()
    await expect(this.requestForm()).toBeVisible()

    await this.requestTraineesButton().click()
    await expect(this.userSearchInput()).toBeVisible()
    await this.userSearchInput().fill(traineeName.split(' ')[0])
    await this.page.locator('.selectPopup button.menu-item', { hasText: traineeName }).click()
    await this.page.keyboard.press('Escape')
    await expect(this.userSearchInput()).toBeHidden()
    await expect(this.requestTraineesButton()).toContainText(traineeName)

    if (maxAttempts !== undefined) {
      await this.requestMaxAttemptsButton().click()
      await expect(this.popupInput()).toBeVisible()
      await this.popupInput().fill(String(maxAttempts))
      await this.popup().getByRole('button').click()
      await expect(this.popupInput()).toBeHidden()
      await expect(this.requestMaxAttemptsButton()).toContainText(String(maxAttempts))
    }

    await expect(this.requestSubmitButton()).toBeEnabled()
    await this.requestSubmitButton().click()
    await this.page.waitForURL((url) => /\/training\/requests\/[^/?#]+/.test(url.pathname))
    return this.getIdFromUrl(/\/training\/requests\/([^/?#]+)/)
  }

  async openTraineesResults (trainingId: string): Promise<void> {
    await (await this.page.goto(this.trainingAppUrl(`trainings/${trainingId}`)))?.finished()
    await expect(this.panelTitle()).toBeVisible()
    await expect(this.resultsTab()).toBeVisible()
    await this.resultsTab().click()
    await expect(this.resultsTab()).toHaveClass(/selected/)
  }

  async expectTraineeResult (
    trainingCode: string,
    traineeName: string,
    state: string,
    passedCount: number,
    total: number,
    score: number
  ): Promise<void> {
    const row = this.page
      .locator('.antiTable-body__row')
      .filter({ hasText: trainingCode })
      .filter({ hasText: traineeName })
    await expect(row).toBeVisible()
    await expect(row).toContainText(state)
    await expect(row).toContainText(`${passedCount}/${total}`)
    await expect(row).toContainText(`${score}%`)
  }

  async cancelRequest (requestId: string): Promise<void> {
    await (await this.page.goto(this.trainingAppUrl(`requests/${requestId}`)))?.finished()
    await expect(this.requestMoreButton()).toBeVisible()
    await this.requestMoreButton().click()
    await this.page.locator('.antiPopup button.ap-menuItem', { hasText: 'Cancel request' }).click()
    await expect(this.requestState()).toContainText('Canceled')
  }

  userSearchInput = (): Locator => this.page.getByPlaceholder('Search...', { exact: true })

  private async startQuestion (
    questionIndex: number,
    kind: 'Single selection' | 'Multiple selection' | 'Ordering'
  ): Promise<void> {
    if (questionIndex === 0) {
      await expect(this.addQuestionEmptyButton()).toBeVisible()
      await this.addQuestionEmptyButton().click()
    } else {
      const divider = this.questionDivider(questionIndex - 1)
      await divider.hover()
      await divider.locator('button').click()
    }
    await expect(this.popup()).toBeVisible()
    await this.popup().getByRole('button', { name: kind, exact: true }).click()
    await expect(this.questionItem(questionIndex)).toBeVisible()
  }

  private async fillQuestion (questionIndex: number, title: string, options: [string, string, string]): Promise<void> {
    const titleInput = this.questionTitleInput(questionIndex)
    await titleInput.fill(title)
    await titleInput.press('Tab')
    await this.page.waitForTimeout(500)

    const firstOption = this.optionInput(questionIndex, 0)
    await firstOption.fill(options[0])
    await firstOption.press('Tab')

    const appendInput = this.appendOptionInput(questionIndex)
    await expect(appendInput).toBeVisible()
    await appendInput.fill(options[1])
    await expect(this.optionInput(questionIndex, 1)).toHaveValue(options[1])
    await appendInput.fill(options[2])
    await expect(this.optionInput(questionIndex, 2)).toHaveValue(options[2])
  }

  private getIdFromUrl (pattern: RegExp): string {
    const match = pattern.exec(new URL(this.page.url()).pathname)
    if (match === null) {
      throw new Error(`Expected id in ${this.page.url()}`)
    }
    return decodeURIComponent(match[1])
  }
}
