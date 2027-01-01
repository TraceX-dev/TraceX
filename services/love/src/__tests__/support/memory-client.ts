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

import type { RestClient } from '@hcengineering/api-client'
import core, {
  findProperty,
  generateId,
  toFindResult,
  TxFactory,
  TxProcessor,
  type AttachedDoc,
  type Doc,
  type FindResult,
  type Ref
} from '@hcengineering/core'

type MemoryRestClient = Pick<RestClient, 'findAll' | 'findOne' | 'createDoc' | 'addCollection' | 'update' | 'remove'>

/** The operations of the platform client that the service uses for guests, over documents in memory. */
export class MemoryClient implements MemoryRestClient {
  readonly docs = new Map<Ref<Doc>, Doc>()
  private readonly txes = new TxFactory(core.account.System)

  put (doc: Partial<Doc> & Pick<Doc, '_id' | '_class'> & Record<string, unknown>): void {
    const base: Pick<Doc, 'space' | 'modifiedOn' | 'modifiedBy'> = {
      space: core.space.Workspace,
      modifiedOn: 0,
      modifiedBy: core.account.System
    }
    this.docs.set(doc._id, { ...base, ...doc })
  }

  findAll: RestClient['findAll'] = async (_class, query) => {
    let found = Array.from(this.docs.values()).filter((it) => it._class === _class)
    for (const [key, value] of Object.entries(query)) {
      found = findProperty(found, key, value)
    }
    return toFindResult(found.map((it) => structuredClone(it))) as FindResult<any>
  }

  findOne: RestClient['findOne'] = async (_class, query) => (await this.findAll(_class, query))[0]

  createDoc: RestClient['createDoc'] = async (_class, space, attributes, id) => {
    const _id = id ?? generateId()
    this.put({ _id, _class, space, ...attributes })
    return _id
  }

  addCollection: RestClient['addCollection'] = async (
    _class,
    space,
    attachedTo,
    attachedToClass,
    collection,
    attributes,
    id,
    modifiedOn,
    modifiedBy
  ) => {
    const _id = id ?? generateId()
    const doc: AttachedDoc = {
      _id,
      _class,
      space,
      attachedTo,
      attachedToClass,
      collection,
      modifiedOn: modifiedOn ?? Date.now(),
      modifiedBy: modifiedBy ?? core.account.System,
      ...attributes
    }
    this.docs.set(_id, doc)
    return _id
  }

  update: RestClient['update'] = async (doc, update) => {
    const stored = this.docs.get(doc._id)
    if (stored === undefined) throw new Error(`No document ${doc._id}`)
    const tx = this.txes.createTxUpdateDoc<Doc>(doc._class, doc.space, doc._id, update)
    this.docs.set(doc._id, TxProcessor.updateDoc2Doc(structuredClone(stored), tx))
    return {}
  }

  remove: RestClient['remove'] = async (doc) => {
    this.docs.delete(doc._id)
    return {}
  }
}
