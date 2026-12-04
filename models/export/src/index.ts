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

import { DOMAIN_MODEL, type Class, type Doc, type Domain, type Ref } from '@hcengineering/core'
import type {
  DocumentExporter,
  DocumentExportFunction,
  DocumentExportPreviewFunction,
  DocumentExportAvailabilityFunction,
  DocumentBulkExportFunction,
  ExportOrigin,
  ExportResultRecord
} from '@hcengineering/export'
import { type Builder, Model, Prop, ArrOf, TypeRef, TypeString, TypeNumber, UX } from '@hcengineering/model'
import core, { TDoc } from '@hcengineering/model-core'
import presentation from '@hcengineering/model-presentation'
import workbench from '@hcengineering/workbench'
import view, { createAction } from '@hcengineering/model-view'
import type { IntlString, Resource } from '@hcengineering/platform'
import notification from '@hcengineering/notification'
import exportPlugin from '@hcengineering/export'

import exportModelPlugin from './plugin'

export { exportId } from '@hcengineering/export'
export * from './migration'
export default exportModelPlugin

export const DOMAIN_EXPORT = 'export' as Domain

@Model(exportPlugin.class.DocumentExporter, core.class.Doc, DOMAIN_MODEL)
export class TDocumentExporter extends TDoc implements DocumentExporter {
  format!: string
  label!: IntlString
  export!: Resource<DocumentExportFunction>
  supportsHeaderFooter?: boolean
  supportsOrientation!: boolean
  preview?: Resource<DocumentExportPreviewFunction>
  isAvailable?: Resource<DocumentExportAvailabilityFunction>
  bulkExport?: Resource<DocumentBulkExportFunction>
  order!: number
}

@Model(exportPlugin.class.ExportResultRecord, core.class.Doc, DOMAIN_EXPORT)
@UX(exportPlugin.string.ImportCompleted, exportPlugin.icon.Import)
export class TExportResultRecord extends TDoc implements ExportResultRecord {
  @Prop(TypeString(), exportPlugin.string.SourceWorkspace)
    sourceWorkspace!: string

  @Prop(TypeString(), exportPlugin.string.TargetWorkspace)
    targetWorkspace!: string

  @Prop(TypeNumber(), exportPlugin.string.ExportedCount)
    exportedCount!: number

  @Prop(ArrOf(TypeRef(core.class.Doc)), exportPlugin.string.ExportedDocumentIds)
    exportedDocumentIds!: Ref<Doc>[]

  @Prop(TypeRef(core.class.Class), exportPlugin.string.ExportedDocumentClass)
    objectClass!: Ref<Class<Doc>>

  @Prop(TypeString(), view.string.Title)
    title?: string
}

@Model(exportPlugin.class.ExportOrigin, core.class.Doc, DOMAIN_EXPORT)
export class TExportOrigin extends TDoc implements ExportOrigin {
  sourceWorkspace!: string
  sourceId!: Ref<Doc>
  sourceClass!: Ref<Class<Doc>>
  targetId!: Ref<Doc>
  targetClass!: Ref<Class<Doc>>
  completed?: boolean
  newVersion?: boolean
  targetProjectDocument?: Ref<Doc>
  versionOf?: Ref<Doc>
  versionMajor?: number
  versionMinor?: number
}

export function createModel (builder: Builder): void {
  builder.createModel(TExportResultRecord, TExportOrigin, TDocumentExporter)

  // Every exported document is looked up by its origin on repeated exports.
  builder.createDoc(core.class.DomainIndexConfiguration, core.space.Model, {
    domain: DOMAIN_EXPORT,
    indexes: [{ keys: { sourceWorkspace: 1, sourceId: 1 } }, { keys: { sourceWorkspace: 1, targetId: 1 } }]
  })

  builder.createDoc(
    exportPlugin.class.DocumentExporter,
    core.space.Model,
    {
      format: 'docx',
      label: exportPlugin.string.ExportFormatWord,
      export: exportPlugin.function.ExportContent,
      supportsOrientation: true,
      isAvailable: exportPlugin.function.CanExportContent,
      order: 20
    },
    exportPlugin.exporter.Word
  )

  builder.createDoc(
    exportPlugin.class.DocumentExporter,
    core.space.Model,
    {
      format: 'md',
      label: exportPlugin.string.ExportFormatMarkdown,
      export: exportPlugin.function.ExportContent,
      supportsOrientation: false,
      isAvailable: exportPlugin.function.CanExportContent,
      order: 30
    },
    exportPlugin.exporter.Markdown
  )

  createAction(
    builder,
    {
      action: exportPlugin.actionImpl.ExportDocuments,
      label: exportPlugin.string.ExportDots,
      icon: exportPlugin.icon.Export,
      category: view.category.General,
      input: 'any',
      target: core.class.Doc,
      context: { mode: ['context', 'browser'], group: 'tools' },
      visibilityTester: exportPlugin.function.CanExport
    },
    exportPlugin.action.ExportDocuments
  )

  builder.mixin(exportPlugin.class.ExportResultRecord, core.class.Class, view.mixin.ObjectPresenter, {
    presenter: view.component.BaseDocPresenter
  })

  builder.mixin(exportPlugin.class.ExportResultRecord, core.class.Class, view.mixin.ObjectPanel, {
    component: exportPlugin.component.ExportResultPanel
  })

  builder.mixin(exportPlugin.class.ExportResultRecord, core.class.Class, view.mixin.ObjectTitle, {
    titleProvider: exportPlugin.function.ExportResultTitleProvider
  })

  builder.createDoc(
    notification.class.NotificationGroup,
    core.space.Model,
    {
      label: exportPlugin.string.Import,
      icon: exportPlugin.icon.Import,
      objectClass: exportPlugin.class.ExportResultRecord
    },
    exportPlugin.ids.ImportNotificationGroup
  )

  builder.createDoc(
    notification.class.NotificationType,
    core.space.Model,
    {
      hidden: false,
      generated: false,
      label: exportPlugin.string.ImportedDocuments,
      group: exportPlugin.ids.ImportNotificationGroup,
      txClasses: [],
      objectClass: exportPlugin.class.ExportResultRecord,
      defaultEnabled: true,
      templates: {
        textTemplate: '{body}',
        htmlTemplate: '<p>{body}</p><p>{link}</p>',
        subjectTemplate: '{title}'
      }
    },
    exportPlugin.ids.ImportedDocumentsNotification
  )

  builder.createDoc(
    presentation.class.ComponentPointExtension,
    core.space.Model,
    {
      extension: workbench.extensions.SpecialViewAction,
      component: exportModelPlugin.component.ExportButton
    },
    exportModelPlugin.extensions.ExportButton
  )
}
