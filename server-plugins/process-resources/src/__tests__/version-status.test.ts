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

import cardPlugin from '@hcengineering/card'
import type { Card, Tag } from '@hcengineering/card'
import core, { ClassifierKind, Hierarchy, ModelDb, TxFactory, TxProcessor } from '@hcengineering/core'
import type { Class, Data, Doc, Ref } from '@hcengineering/core'
import process, { ExecutionStatus } from '@hcengineering/process'
import type { Execution, Process, State, Transition } from '@hcengineering/process'
import type { TriggerControl } from '@hcengineering/server-core'
import { OnCardUpdate } from '../index'

const PREVIOUS_VERSION = 'previous-version' as Ref<Card>
const LATEST_VERSION = 'latest-version' as Ref<Card>
const PREVIOUS_TAG = 'previous-version-tag' as Ref<Tag>
const LATEST_TAG = 'latest-version-tag' as Ref<Tag>
const PROCESS_ID = 'version-process' as Ref<Process>
const STATE_ID = 'version-process-state' as Ref<State>
const TX_FACTORY = new TxFactory(core.account.System, true)

interface VersionStatusCase {
  name: string
  masterTag: Process['masterTag']
  activeCard?: Ref<Card>
  isEffective?: boolean
  starts: boolean
}

const CASES: VersionStatusCase[] = [
  { name: 'the tag on the previous version', masterTag: PREVIOUS_TAG, starts: true },
  { name: 'a tag only on the latest version', masterTag: LATEST_TAG, starts: false },
  {
    name: 'an active execution on the latest version',
    masterTag: cardPlugin.class.Card,
    activeCard: LATEST_VERSION,
    starts: true
  },
  {
    name: 'an active execution on the previous version',
    masterTag: cardPlugin.class.Card,
    activeCard: PREVIOUS_VERSION,
    starts: false
  },
  {
    name: 'an active execution on the previous version when making the latest effective',
    masterTag: cardPlugin.class.Card,
    activeCard: PREVIOUS_VERSION,
    isEffective: true,
    starts: false
  }
]

it.each(CASES)('handles $name', async ({ masterTag, activeCard, isEffective = false, starts }) => {
  const hierarchy = new Hierarchy()
  const classes: Array<[Ref<Class<Doc>>, Ref<Class<Doc>> | undefined, ClassifierKind]> = [
    [core.class.Obj, undefined, ClassifierKind.CLASS],
    [core.class.Doc, core.class.Obj, ClassifierKind.CLASS],
    [core.class.Tx, core.class.Doc, ClassifierKind.CLASS],
    [core.class.TxCUD, core.class.Tx, ClassifierKind.CLASS],
    [core.class.TxUpdateDoc, core.class.TxCUD, ClassifierKind.CLASS],
    [cardPlugin.class.Card, core.class.Doc, ClassifierKind.CLASS],
    [PREVIOUS_TAG, cardPlugin.class.Card, ClassifierKind.MIXIN],
    [LATEST_TAG, cardPlugin.class.Card, ClassifierKind.MIXIN],
    [process.class.Process, core.class.Doc, ClassifierKind.CLASS],
    [process.class.Transition, core.class.Doc, ClassifierKind.CLASS],
    [process.class.Execution, core.class.Doc, ClassifierKind.CLASS],
    [process.class.ProcessToDo, core.class.Doc, ClassifierKind.CLASS]
  ]
  for (const [id, parent, kind] of classes) {
    const data: Data<Class<Doc>> = { kind, extends: parent, label: core.string.Class }
    hierarchy.tx(TX_FACTORY.createTxCreateDoc(core.class.Class, core.space.Model, data, id))
  }

  const modelDb = new ModelDb(hierarchy)
  const space = core.space.Workspace
  const cardData: Data<Card> = {
    baseId: PREVIOUS_VERSION,
    title: 'Versioned card',
    content: '' as Card['content'],
    rank: '',
    parentInfo: [],
    blobs: {}
  }
  const previousData: Data<Card> = { ...cardData, version: 1, isLatest: false, isEffective: false }
  const latestData: Data<Card> = { ...cardData, version: 2, isLatest: true, isEffective: true }
  const previous = TX_FACTORY.createTxCreateDoc(cardPlugin.class.Card, space, previousData, PREVIOUS_VERSION)
  const latest = TX_FACTORY.createTxCreateDoc(cardPlugin.class.Card, space, latestData, LATEST_VERSION)
  modelDb.addDoc({ ...TxProcessor.createDoc2Doc(previous), [PREVIOUS_TAG]: {} })
  modelDb.addDoc({ ...TxProcessor.createDoc2Doc(latest), [LATEST_TAG]: {} })

  const processData: Data<Process> = {
    masterTag,
    autoStart: true,
    name: 'Version process',
    description: '',
    context: {},
    rank: ''
  }
  const transitionData: Data<Transition> = {
    process: PROCESS_ID,
    from: null,
    to: STATE_ID,
    trigger: isEffective ? process.trigger.OnVersionEffective : process.trigger.OnVersionIneffective,
    triggerParams: {},
    actions: [],
    rank: ''
  }
  const definition = TX_FACTORY.createTxCreateDoc(process.class.Process, space, processData, PROCESS_ID)
  const transition = TX_FACTORY.createTxCreateDoc(process.class.Transition, space, transitionData)
  modelDb.addDoc(TxProcessor.createDoc2Doc(definition))
  modelDb.addDoc(TxProcessor.createDoc2Doc(transition))
  if (activeCard !== undefined) {
    const executionData: Data<Execution> = {
      process: PROCESS_ID,
      currentState: STATE_ID,
      card: activeCard,
      status: ExecutionStatus.Active,
      rollback: [],
      context: { __contextId: true }
    }
    const execution = TX_FACTORY.createTxCreateDoc(process.class.Execution, space, executionData)
    modelDb.addDoc(TxProcessor.createDoc2Doc(execution))
  }

  const control: Partial<TriggerControl> = {
    hierarchy,
    modelDb,
    txFactory: TX_FACTORY,
    findAll: async (_ctx, _class, query, options) => modelDb.findAllSync(_class, query, options)
  }
  const cardId = isEffective ? LATEST_VERSION : PREVIOUS_VERSION
  const update = TX_FACTORY.createTxUpdateDoc<Card>(cardPlugin.class.Card, space, cardId, { isEffective })
  const txes = await OnCardUpdate([update], control as TriggerControl)

  expect(txes).toHaveLength(starts ? 1 : 0)
  if (starts) {
    expect(txes[0]).toMatchObject({
      objectClass: process.class.Execution,
      attributes: { process: PROCESS_ID, card: cardId }
    })
  }
})
