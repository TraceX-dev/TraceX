//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { type IntlString, mergeIds } from '@hcengineering/platform'
import exportPlugin, { exportId } from '@hcengineering/export'

export default mergeIds(exportId, exportPlugin, {
  string: {
    WorkspaceNamePattern: '' as IntlString,
    DataToExport: '' as IntlString,
    ExportDocuments: '' as IntlString,
    ExportMilestones: '' as IntlString,
    ExportIssues: '' as IntlString,
    ExportTestCases: '' as IntlString,
    ExportTestRuns: '' as IntlString,
    ExportTestPlans: '' as IntlString,
    ExportJSON: '' as IntlString,
    ExportCSV: '' as IntlString,
    ExportUnifiedFormat: '' as IntlString,
    ExportIncludeContent: '' as IntlString,
    ExportEverything: '' as IntlString,
    ExportAttributesOnly: '' as IntlString,
    ExportRequestSuccess: '' as IntlString,
    ExportRequestSuccessMessage: '' as IntlString,
    ExportRequestFailed: '' as IntlString,
    ExportRequestFailedMessage: '' as IntlString,
    ExportSource: '' as IntlString,
    ExportSelected: '' as IntlString,
    ExportAll: '' as IntlString,
    ExportStarted: '' as IntlString,
    ExportToWorkspaceCompleted: '' as IntlString,
    ExportToWorkspaceCompletedMessage: '' as IntlString,
    ExportToWorkspaceFailed: '' as IntlString,
    ExportStartedMessage: '' as IntlString,
    SelectWorkspace: '' as IntlString,
    SelectWorkspaceToExport: '' as IntlString<{ count: number }>,
    SelectWorkspaceToExportSpace: '' as IntlString,
    SelectSpace: '' as IntlString,
    NoSelectedDocuments: '' as IntlString,
    NoDocumentsMatchedFilters: '' as IntlString,
    RequestPermissionToImport: '' as IntlString,
    ExportOnlyEffective: '' as IntlString,
    ExportFilterMode: '' as IntlString,
    ExportFilterEffectiveOnly: '' as IntlString,
    ExportFilterSkipArchivedObsolete: '' as IntlString,
    ExportFilterAll: '' as IntlString,
    ExportChildDocuments: '' as IntlString,
    ExportChildDocumentsDescription: '' as IntlString,
    ExistingDocumentsMode: '' as IntlString,
    ExistingDocumentsSkip: '' as IntlString,
    ExistingDocumentsNewVersion: '' as IntlString,
    ExistingDocumentsSkipDescription: '' as IntlString,
    ExistingDocumentsNewVersionDescription: '' as IntlString,
    ExportRequiresWorkspace: '' as IntlString,
    NothingToExport: '' as IntlString,
    AlreadyImportedSkipped: '' as IntlString<{ count: number }>,
    NewDraftVersionsCreated: '' as IntlString<{ count: number }>,

    // Table export dialog
    ExportMarkdown: '' as IntlString,
    ExportScopeSelected: '' as IntlString<{ count: number }>,
    ExportScopeLoaded: '' as IntlString<{ count: number }>,
    ExportFileName: '' as IntlString
  }
})
