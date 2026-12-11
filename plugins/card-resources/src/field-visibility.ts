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

import type { Card, MasterTag } from '@hcengineering/card'
import { type Data, type Doc, fillDefaults, type Hierarchy, isAttributeVisible, type Ref } from '@hcengineering/core'

export function getCreateDraft (hierarchy: Hierarchy, type: Ref<MasterTag>, data: Partial<Data<Card>>): Doc {
  const draft = { ...fillDefaults(hierarchy, { ...data }, type), _class: type }
  return draft as Doc
}

export function getVisibleCreateData<T extends Partial<Data<Card>>> (
  hierarchy: Hierarchy,
  type: Ref<MasterTag>,
  data: T
): T {
  const draft = getCreateDraft(hierarchy, type, data)
  let visible = data
  for (const [key, attribute] of hierarchy.getAllAttributes(type)) {
    if (Object.hasOwn(data, key) && !isAttributeVisible(hierarchy, attribute, draft)) {
      if (visible === data) visible = { ...data }
      Reflect.deleteProperty(visible, key)
    }
  }
  return visible
}
