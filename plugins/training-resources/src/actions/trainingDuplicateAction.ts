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

import { translate } from '@hcengineering/platform'
import { getCurrentLanguage } from '@hcengineering/theme'
import { focusActionWithAvailability } from '@hcengineering/questions-resources'
import { type Training } from '@hcengineering/training'
import { duplicateTraining } from '@hcengineering/training-common'
import { getClient } from '@hcengineering/presentation'
import { addNotification } from '@hcengineering/ui'
import TrainingNotification from '../components/TrainingNotification.svelte'
import training from '../plugin'
import { canViewTrainingOverview, canViewTrainingQuestions, canCreateTraining } from '../utils'
import { getTrainingAccess, getTrainingContext } from '../utils/training-access'

export const trainingDuplicateAction = focusActionWithAvailability<Training>(
  async (object: Training) => {
    return canCreateTraining() && (await canViewTrainingOverview(object)) && canViewTrainingQuestions(object)
  },
  async (object: Training) => {
    const ops = getClient().apply()
    const newTrainingRef = await duplicateTraining(getTrainingContext(), ops, getTrainingAccess(), object)
    await ops.commit()

    addNotification(
      await translate(training.string.TrainingCreated, {}, getCurrentLanguage()),
      '',
      TrainingNotification,
      { id: newTrainingRef }
    )
  }
)
