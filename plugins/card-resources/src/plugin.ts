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

import card, { type Card, cardId } from '@hcengineering/card'
import { type Client, type Permission, type Doc, type Ref } from '@hcengineering/core'
import type {
  CanCreateIntegrationTarget,
  CreateIntegrationTarget,
  GetIntegrationTargetAllowedSpaceClasses,
  GetIntegrationTargetCommentBackend,
  UpdateIntegrationTarget
} from '@hcengineering/integration'
import { type IntlString, mergeIds, type Resource } from '@hcengineering/platform'
import { type ObjectSearchCategory, type ObjectSearchFactory } from '@hcengineering/presentation'
import { type AnyComponent } from '@hcengineering/ui/src/types'
import type { ViewletDescriptor, Viewlet } from '@hcengineering/view'
import type { ValueFormatter } from '@hcengineering/converter'

import type { PrintDataProvider } from '@hcengineering/print'
export default mergeIds(cardId, card, {
  component: {
    ManageMasterTags: '' as AnyComponent,
    ManageMasterTagsContent: '' as AnyComponent,
    ManageMasterTagsTools: '' as AnyComponent,
    MasterTags: '' as AnyComponent,
    CreateTag: '' as AnyComponent,
    DuplicateCard: '' as AnyComponent,
    CardPresenter: '' as AnyComponent,
    CardSearchTitle: '' as AnyComponent,
    CardsPresenter: '' as AnyComponent,
    FavoriteCardPresenter: '' as AnyComponent,
    EditCard: '' as AnyComponent,
    Main: '' as AnyComponent,
    GeneralSection: '' as AnyComponent,
    ProperitiesSection: '' as AnyComponent,
    TagsSection: '' as AnyComponent,
    ChildsSection: '' as AnyComponent,
    RelationsSection: '' as AnyComponent,
    ChangeTagParentPopup: '' as AnyComponent,
    SetParentActionPopup: '' as AnyComponent,
    RelationSetting: '' as AnyComponent,
    ViewsSection: '' as AnyComponent,
    EditView: '' as AnyComponent,
    CardEditor: '' as AnyComponent,
    CardSpaceEditor: '' as AnyComponent,
    CardRefPresenter: '' as AnyComponent,
    ChangeType: '' as AnyComponent,
    CreateCardButton: '' as AnyComponent,
    CreateSpace: '' as AnyComponent,
    SpacePresenter: '' as AnyComponent,
    TypesNavigator: '' as AnyComponent,
    RolesSection: '' as AnyComponent,
    EditRole: '' as AnyComponent,
    CardWidget: '' as AnyComponent,
    CardWidgetTab: '' as AnyComponent,
    CreateCard: '' as AnyComponent,
    CardHeaderButton: '' as AnyComponent,
    CreateRolePopup: '' as AnyComponent,
    MyCards: '' as AnyComponent,
    CardGridView: '' as AnyComponent
  },
  function: {
    PrintData: '' as Resource<PrintDataProvider>,
    CardFactory: '' as Resource<(props?: Record<string, any>) => Promise<Ref<Doc> | undefined>>,
    CardReferenceObjectProvider: '' as Resource<
      <T extends Doc>(client: Client, ref: Ref<T>, doc?: T) => Promise<Doc | undefined>
    >,
    FormatCardMarkdownValue: '' as Resource<ValueFormatter>,
    CheckChildrenSectionVisibility: '' as Resource<(doc: Card) => Promise<boolean>>,
    CreateIntegrationTarget: '' as Resource<CreateIntegrationTarget>,
    UpdateIntegrationTarget: '' as Resource<UpdateIntegrationTarget>,
    CanCreateIntegrationTarget: '' as Resource<CanCreateIntegrationTarget>,
    GetIntegrationTargetAllowedSpaceClasses: '' as Resource<GetIntegrationTargetAllowedSpaceClasses>,
    GetIntegrationTargetCommentBackend: '' as Resource<GetIntegrationTargetCommentBackend>
  },
  permission: {
    CreateCard: '' as Ref<Permission>,
    RemoveCard: '' as Ref<Permission>,
    UpdateCard: '' as Ref<Permission>,
    AddTag: '' as Ref<Permission>,
    RemoveTag: '' as Ref<Permission>,
    ForbidCreateCard: '' as Ref<Permission>,
    ForbidRemoveCard: '' as Ref<Permission>,
    ForbidUpdateCard: '' as Ref<Permission>,
    ForbidAddTag: '' as Ref<Permission>,
    ForbidRemoveTag: '' as Ref<Permission>,
    LockSection: '' as Ref<Permission>,
    UnlockSection: '' as Ref<Permission>
  },
  sectionComponent: {
    AttachmentsSection: '' as AnyComponent,
    ChildrenSection: '' as AnyComponent,
    ContentSection: '' as AnyComponent,
    PropertiesSection: '' as AnyComponent,
    RelationsSection: '' as AnyComponent,
    OldMessagesSection: '' as AnyComponent
  },
  completion: {
    CardQuery: '' as Resource<ObjectSearchFactory>,
    CardCategory: '' as Ref<ObjectSearchCategory>
  },
  viewlet: {
    CardTable: '' as Ref<Viewlet>,
    CardList: '' as Ref<Viewlet>,
    CardChildList: '' as Ref<Viewlet>,
    CardFeedDescriptor: '' as Ref<ViewletDescriptor>,
    CardFeed: '' as Ref<Viewlet>,
    CardGridDescriptor: '' as Ref<ViewletDescriptor>,
    CardGrid: '' as Ref<Viewlet>,
    CardRelationshipTable: '' as Ref<Viewlet>
  },
  string: {
    YamlEditor: '' as IntlString,
    YamlSource: '' as IntlString,
    YamlOpenFile: '' as IntlString,
    YamlDownload: '' as IntlString,
    YamlValid: '' as IntlString,
    YamlSaveCurrent: '' as IntlString,
    YamlCreateNew: '' as IntlString,
    CreateMasterTag: '' as IntlString,
    CreateTag: '' as IntlString,
    Content: '' as IntlString,
    Parent: '' as IntlString,
    ChangeTagParent: '' as IntlString,
    ChangeTagParentBlocked: '' as IntlString,
    CardLibrary: '' as IntlString,
    ConfigDescription: '' as IntlString,
    SearchCard: '' as IntlString,
    MinimizeAll: '' as IntlString,
    ExpandAll: '' as IntlString,
    DeleteTag: '' as IntlString,
    DeleteTagConfirm: '' as IntlString,
    DeleteMasterTag: '' as IntlString,
    DeleteMasterTagConfirm: '' as IntlString,
    TagRelations: '' as IntlString,
    UnsetParent: '' as IntlString,
    SetParent: '' as IntlString,
    CreateChild: '' as IntlString,
    Children: '' as IntlString,
    CreateView: '' as IntlString,
    EditView: '' as IntlString,
    SelectViewType: '' as IntlString,
    Document: '' as IntlString,
    Documents: '' as IntlString,
    ChangeType: '' as IntlString,
    ChangeTypeWarning: '' as IntlString,
    MasterDetailViews: '' as IntlString,
    SelectType: '' as IntlString,
    SelectTypeAndSpace: '' as IntlString,
    SelectParentFirst: '' as IntlString,
    CreateSpace: '' as IntlString,
    NumberTypes: '' as IntlString,
    Properties: '' as IntlString,
    Actions: '' as IntlString,
    RichtextProperties: '' as IntlString,
    NoChildren: '' as IntlString,
    AddCollaborators: '' as IntlString,
    CardTitle: '' as IntlString,
    CardContent: '' as IntlString,
    Post: '' as IntlString,
    ShowLess: '' as IntlString,
    Duplicate: '' as IntlString,
    Export: '' as IntlString,
    Import: '' as IntlString,
    NewVersion: '' as IntlString,
    VersionCreationUnavailable: '' as IntlString,
    Versioning: '' as IntlString,
    VersionCreationManagedByProcess: '' as IntlString,
    VersionEffectiveManagedByProcess: '' as IntlString,
    EnableVersioning: '' as IntlString,
    EnableVersioningConfirm: '' as IntlString,
    NewVersionConfirmation: '' as IntlString,
    RelationCopyDescr: '' as IntlString,
    CreateCardPersmissionDescription: '' as IntlString,
    UpdateCardPersmissionDescription: '' as IntlString,
    RemoveCardPersmissionDescription: '' as IntlString,
    AddTagPersmissionDescription: '' as IntlString,
    RemoveTagPersmissionDescription: '' as IntlString,
    RemoveCard: '' as IntlString,
    UpdateCard: '' as IntlString,
    CreateCardPermission: '' as IntlString,
    AddTagPermission: '' as IntlString,
    RemoveTag: '' as IntlString,
    ForbidCreateCardPersmissionDescription: '' as IntlString,
    ForbidUpdateCardPersmissionDescription: '' as IntlString,
    ForbidRemoveCardPersmissionDescription: '' as IntlString,
    ForbidAddTagPersmissionDescription: '' as IntlString,
    ForbidRemoveTagPersmissionDescription: '' as IntlString,
    ForbidRemoveCard: '' as IntlString,
    ForbidUpdateCard: '' as IntlString,
    ForbidCreateCardPermission: '' as IntlString,
    ForbidAddTagPermission: '' as IntlString,
    ForbidRemoveTag: '' as IntlString,
    CardUpdated: '' as IntlString,
    AssignedToMe: '' as IntlString,
    CardCreated: '' as IntlString,
    MyCards: '' as IntlString,
    GotoMyCards: '' as IntlString,
    Description: '' as IntlString,
    SingleColumn: '' as IntlString,
    BaseType: '' as IntlString,
    BaseTypeDescription: '' as IntlString,
    TwoColumns: '' as IntlString,
    LayoutAuto: '' as IntlString
  }
})
