//
// Copyright © 2026 TraceX.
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

import { cardChangeTypeTool } from './card.change-type'
import { cardCreateTool } from './card.create'
import { cardGetTool } from './card.get'
import { cardListSpacesTool } from './card.list_spaces'
import { cardMasterTagDetailsTool } from './card.master_tag_details'
import { cardListMasterTagsTool } from './card.master_tag_list'
import { cardSearchTool } from './card.search'
import { cardUpdateTool } from './card.update'

export const cardTools = [
  cardListSpacesTool,
  cardListMasterTagsTool,
  cardMasterTagDetailsTool,
  cardGetTool,
  cardSearchTool,
  cardCreateTool,
  cardUpdateTool,
  cardChangeTypeTool
]
