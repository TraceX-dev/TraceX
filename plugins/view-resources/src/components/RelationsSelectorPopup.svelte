<!--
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
-->
<script lang="ts">
  import core, { Association, Doc, Ref, Relation } from '@hcengineering/core'
  import { createQuery, getClient, ObjectPopup } from '@hcengineering/presentation'
  import ObjectPresenter from './ObjectPresenter.svelte'

  export let association: string
  export let target: Doc

  const parts = association.split('_')
  const associationId = parts[0] as Ref<Association>
  const direction = parts[1]

  let relations: Relation[] = []
  let occupiedObjects: Ref<Doc>[] = []

  const client = getClient()

  const assoc = client.getModel().getObject(associationId)

  const multiSelect = assoc.type === 'N:N' || (assoc.type === '1:N' && direction === 'b')

  const targetClass = direction === 'a' ? assoc.classA : assoc.classB

  $: selectedObjects = relations.map((p) => (direction === 'a' ? p.docA : p.docB))

  const query = createQuery()
  query.query(
    core.class.Relation,
    {
      association: associationId,
      [direction === 'a' ? 'docB' : 'docA']: target._id
    },
    (res) => {
      relations = res
    }
  )

  const occupiedQuery = createQuery()
  const hasSingleTarget = assoc.type === '1:1' || (assoc.type === '1:N' && direction === 'b')
  if (hasSingleTarget) {
    occupiedQuery.query(core.class.Relation, { association: associationId }, (res) => {
      occupiedObjects = res.map((relation) => (direction === 'b' ? relation.docB : relation.docA))
    })
  }

  $: ignoredObjects = [target._id, ...occupiedObjects.filter((id) => !selectedObjects.includes(id))]

  async function handler (e: CustomEvent<Ref<Doc> | Ref<Doc>[] | null | undefined>): Promise<void> {
    if (e.detail != null) {
      const currentSet = new Set(selectedObjects)
      const newSet = new Set(Array.isArray(e.detail) ? e.detail : [e.detail])
      for (const _id of newSet) {
        if (_id !== target._id && !currentSet.has(_id)) {
          await client.createDoc<Relation>(associationId, core.space.Workspace, {
            association: associationId,
            docA: direction === 'a' ? _id : target._id,
            docB: direction === 'b' ? _id : target._id
          })
        }
      }
      for (const _id of currentSet) {
        if (!newSet.has(_id)) {
          const relation = relations.find((p) => p[direction === 'b' ? 'docB' : 'docA'] === _id)
          if (relation !== undefined) {
            await client.remove(relation)
          }
        }
      }
    }
  }
</script>

<ObjectPopup
  _class={targetClass}
  {multiSelect}
  {selectedObjects}
  ignoreObjects={ignoredObjects}
  on:close={handler}
  on:update={handler}
>
  <svelte:fragment slot="item" let:item>
    <ObjectPresenter value={item} props={{ type: 'text' }} />
  </svelte:fragment>
</ObjectPopup>
