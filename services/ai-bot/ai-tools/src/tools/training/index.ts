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

import { trainingSearchTool } from './training-search'
import { trainingGetTool } from './training-get'
import { trainingCreateTool } from './training-create'
import { trainingUpdateTool } from './training-update'
import { trainingDeleteTool } from './training-delete'
import { trainingDuplicateTool } from './training-duplicate'
import { trainingCreateRevisionTool } from './training-create-revision'
import { trainingPublishTool } from './training-publish'
import { trainingQuestionListTool } from './training-question-list'
import { trainingQuestionCreateTool } from './training-question-create'
import { trainingQuestionUpdateTool } from './training-question-update'
import { trainingQuestionDeleteTool } from './training-question-delete'
import { trainingQuestionReorderTool } from './training-question-reorder'
import { trainingAssignmentTargetsTool } from './training-assignment-targets'
import { trainingRequestSearchTool } from './training-request-search'
import { trainingRequestGetTool } from './training-request-get'
import { trainingRequestCreateTool } from './training-request-create'
import { trainingRequestUpdateTraineesTool } from './training-request-update-trainees'
import { trainingRequestCancelTool } from './training-request-cancel'
import { trainingRequestSendReminderTool } from './training-request-send-reminder'
import { trainingResultsTool } from './training-results'

export const trainingTools = [
  trainingSearchTool,
  trainingGetTool,
  trainingCreateTool,
  trainingUpdateTool,
  trainingDeleteTool,
  trainingDuplicateTool,
  trainingCreateRevisionTool,
  trainingPublishTool,
  trainingQuestionListTool,
  trainingQuestionCreateTool,
  trainingQuestionUpdateTool,
  trainingQuestionDeleteTool,
  trainingQuestionReorderTool,
  trainingAssignmentTargetsTool,
  trainingRequestSearchTool,
  trainingRequestGetTool,
  trainingRequestCreateTool,
  trainingRequestUpdateTraineesTool,
  trainingRequestCancelTool,
  trainingRequestSendReminderTool,
  trainingResultsTool
]
