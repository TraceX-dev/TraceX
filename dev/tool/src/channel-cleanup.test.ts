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

import activity from '@hcengineering/activity'
import attachment from '@hcengineering/attachment'
import chunter from '@hcengineering/chunter'
import core, {
  ClassifierKind,
  TxOperations,
  toFindResult,
  type AnyAttribute,
  type AttachedDoc,
  type Class,
  type Client,
  type Collection,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Hierarchy,
  type PersonId,
  type Ref,
  type RefTo,
  type Space,
  type Tx,
  type TxApplyIf,
  type WorkspaceUuid
} from '@hcengineering/core'
import { getEmbeddedLabel } from '@hcengineering/platform'
import serverCore from '@hcengineering/server-core'
import {
  applyChannelCleanupPlan,
  createChannelCleanupPlan,
  parseChannelCleanupPlan,
  parseChannelCleanupSelection,
  type ApplyChannelCleanupOptions
} from './channel-cleanup'

const WORKSPACE = 'workspace-one' as WorkspaceUuid
const CONTEXT = 'notification:class:DocNotifyContext' as Ref<Class<Doc>>
const INBOX = 'notification:class:InboxNotification' as Ref<Class<Doc>>
const ACTIVITY_INBOX = 'notification:class:ActivityInboxNotification' as Ref<Class<Doc>>
const TASK = 'test:class:Task' as Ref<Class<Doc>>
const SECRET = 'top secret message text'
const OPTIONS: ApplyChannelCleanupOptions = { maintenanceConfirmed: true }

interface ClassInfo {
  extends?: Ref<Class<Doc>>
  domain?: string
  attributes?: Record<string, AnyAttribute['type']>
}

function ref (to: Ref<Class<Doc>>): AnyAttribute['type'] {
  const type: RefTo<Doc> = { _class: core.class.RefTo, label: getEmbeddedLabel('Reference'), to }
  return type
}

function collection (of: Ref<Class<Doc>>): AnyAttribute['type'] {
  const type: Collection<AttachedDoc> = { _class: core.class.Collection, label: getEmbeddedLabel('Items'), of }
  return type
}

const CLASSES = new Map<Ref<Class<Doc>>, ClassInfo>([
  [core.class.Doc, { attributes: { _id: ref(core.class.Doc), space: ref(core.class.Space) } }],
  [core.class.AttachedDoc, { extends: core.class.Doc, attributes: { attachedTo: ref(core.class.Doc) } }],
  [core.class.Space, { extends: core.class.Doc, domain: 'space' }],
  [
    chunter.class.ChunterSpace,
    { extends: core.class.Space, attributes: { messages: collection(activity.class.ActivityMessage) } }
  ],
  [chunter.class.Channel, { extends: chunter.class.ChunterSpace }],
  [activity.class.ActivityMessage, { extends: core.class.AttachedDoc, domain: 'activity' }],
  [chunter.class.ChatMessage, { extends: activity.class.ActivityMessage }],
  [chunter.class.ThreadMessage, { extends: chunter.class.ChatMessage }],
  [activity.class.ActivityReference, { extends: activity.class.ActivityMessage }],
  [
    activity.class.DocUpdateMessage,
    { extends: activity.class.ActivityMessage, attributes: { objectId: ref(core.class.Doc) } }
  ],
  [activity.class.Reaction, { extends: core.class.AttachedDoc, domain: 'reaction' }],
  [
    attachment.class.Attachment,
    { extends: core.class.AttachedDoc, domain: 'attachment', attributes: { file: ref(core.class.Blob) } }
  ],
  [
    attachment.class.Drawing,
    { extends: core.class.Doc, domain: 'attachment', attributes: { parent: ref(core.class.Blob) } }
  ],
  [CONTEXT, { extends: core.class.Doc, domain: 'notification-dnc', attributes: { objectId: ref(core.class.Doc) } }],
  [INBOX, { extends: core.class.Doc, domain: 'notification' }],
  [ACTIVITY_INBOX, { extends: INBOX }],
  [
    activity.class.SavedMessage,
    { extends: core.class.Doc, domain: 'preference', attributes: { attachedTo: ref(activity.class.ActivityMessage) } }
  ],
  [TASK, { extends: core.class.Doc, domain: 'task', attributes: { related: ref(core.class.Doc) } }]
])

function doc (id: string, _class: Ref<Class<Doc>>, space: string, extra: Record<string, unknown> = {}): Doc {
  const document: Doc = {
    _id: id as Ref<Doc>,
    _class,
    space: space as Ref<Space>,
    modifiedOn: 1,
    modifiedBy: 'test-user' as PersonId
  }
  return Object.assign(document, extra)
}

function attached (
  id: string,
  _class: Ref<Class<Doc>>,
  space: string,
  parent: Doc,
  collectionName: string,
  extra = {}
): Doc {
  return doc(id, _class, space, {
    attachedTo: parent._id,
    attachedToClass: parent._class,
    collection: collectionName,
    ...extra
  })
}

class WorkspaceClient {
  readonly stored = new Map<string, Doc>()
  readonly transactions: Tx[] = []
  commitsBeforeFailure: number | undefined
  readonly deletionParticipants = new Set<string>([chunter.class.ChatMessage])
  /** Records a server trigger removes together with the key record, like notification contexts of a message. */
  readonly triggers = new Map<string, string[]>()

  constructor () {
    const channel = doc('channel-a', chunter.class.Channel, core.space.Space, {
      name: 'secret',
      archived: true,
      private: true,
      members: ['user-1']
    })
    const kept = doc('channel-b', chunter.class.Channel, core.space.Space, {
      name: 'keep',
      archived: false,
      private: false,
      members: []
    })
    const task = doc('task-1', TASK, 'task-space')
    const message = attached('msg-1', chunter.class.ChatMessage, 'channel-a', channel, 'messages', { message: SECRET })
    const reply = attached('reply-1', chunter.class.ThreadMessage, 'channel-a', message, 'replies', { message: SECRET })
    const context = doc('ctx-1', CONTEXT, 'personal-1', { objectId: 'channel-a', objectSpace: 'channel-a' })
    for (const document of [
      channel,
      kept,
      task,
      message,
      reply,
      context,
      attached('reaction-1', activity.class.Reaction, 'channel-a', reply, 'reactions'),
      attached('att-1', attachment.class.Attachment, 'channel-a', message, 'attachments', { file: 'blob-1' }),
      doc('drawing-1', attachment.class.Drawing, core.space.Workspace, { parent: 'blob-1' }),
      attached('update-1', activity.class.DocUpdateMessage, 'channel-a', channel, 'docUpdateMessages', {
        objectId: 'channel-a'
      }),
      doc('ctx-2', CONTEXT, 'personal-1', { objectId: 'msg-1', objectSpace: 'channel-a' }),
      doc('inbox-1', ACTIVITY_INBOX, 'personal-1', {
        docNotifyContext: 'ctx-1',
        objectId: 'channel-a',
        attachedTo: 'msg-1'
      }),
      doc('saved-1', activity.class.SavedMessage, 'preference-1', { attachedTo: 'reply-1' }),
      attached('ref-1', activity.class.ActivityReference, 'task-space', task, 'references', {
        srcDocId: 'channel-a',
        attachedDocId: 'msg-1',
        message: SECRET
      }),
      attached('msg-b', chunter.class.ChatMessage, 'channel-b', kept, 'messages'),
      doc('ctx-b', CONTEXT, 'personal-1', { objectId: 'channel-b', objectSpace: 'channel-b' })
    ]) {
      this.add(document)
    }
  }

  add (document: Doc): void {
    this.stored.set(document._id, structuredClone(document))
  }

  private info (_class: Ref<Class<Doc>>): ClassInfo {
    const info = CLASSES.get(_class)
    if (info === undefined) throw new Error(`Unknown class ${_class}`)
    return info
  }

  private isDerived (_class: Ref<Class<Doc>>, base: Ref<Class<Doc>>): boolean {
    let current: Ref<Class<Doc>> | undefined = _class
    while (current !== undefined) {
      if (current === base) return true
      current = CLASSES.get(current)?.extends
    }
    return false
  }

  private domain (_class: Ref<Class<Doc>>): string | undefined {
    let current: Ref<Class<Doc>> | undefined = _class
    while (current !== undefined) {
      const info = CLASSES.get(current)
      if (info?.domain !== undefined) return info.domain
      current = info?.extends
    }
    return undefined
  }

  getHierarchy (): Hierarchy {
    const hierarchy: Partial<Hierarchy> = {
      getClass: jest.fn().mockImplementation((_id: Ref<Class<Doc>>) => {
        const definition: Partial<Class<Doc>> = { _id, kind: ClassifierKind.CLASS, extends: this.info(_id).extends }
        return definition as Class<Doc>
      }),
      findClass: jest
        .fn()
        .mockImplementation((_id: Ref<Class<Doc>>) => (CLASSES.has(_id) ? hierarchy.getClass?.(_id) : undefined)),
      getAllAttributes: jest.fn().mockImplementation((_class: Ref<Class<Doc>>) => {
        const result = new Map<string, AnyAttribute>()
        let current: Ref<Class<Doc>> | undefined = _class
        while (current !== undefined) {
          for (const [name, type] of Object.entries(this.info(current).attributes ?? {})) {
            const attribute: Partial<AnyAttribute> = { name, type, attributeOf: current }
            if (!result.has(name)) result.set(name, attribute as AnyAttribute)
          }
          current = this.info(current).extends
        }
        return result
      }),
      hasMixin: jest
        .fn()
        .mockImplementation(
          (target: Doc, mixin: string) =>
            mixin === serverCore.mixin.ObjectDDParticipant && this.deletionParticipants.has(target._id)
        ),
      isMixin: jest.fn().mockReturnValue(false),
      isDerived: jest
        .fn()
        .mockImplementation((_class: Ref<Class<Doc>>, base: Ref<Class<Doc>>) => this.isDerived(_class, base)),
      findDomain: jest.fn().mockImplementation((_class: Ref<Class<Doc>>) => this.domain(_class)),
      getDescendants: jest.fn().mockReturnValue([...CLASSES.keys()])
    }
    return hierarchy as Hierarchy
  }

  async findAll<T extends Doc>(
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    const found: Doc[] = []
    for (const document of this.stored.values()) {
      if (!this.isDerived(document._class, _class)) continue
      // Like the server, hide data of archived channels unless asked for.
      const space = this.stored.get(document.space)
      if (options?.showArchived !== true && Reflect.get(space ?? {}, 'archived') === true) continue
      if (options?.showArchived !== true && Reflect.get(document, 'archived') === true) continue
      const matches = Object.entries(query).every(([key, expected]) => {
        const actual: unknown = Reflect.get(document, key)
        if (typeof expected === 'object' && expected !== null && '$in' in expected && Array.isArray(expected.$in)) {
          return Array.isArray(actual)
            ? actual.some((value) => expected.$in.includes(value))
            : expected.$in.includes(actual)
        }
        return actual === expected
      })
      if (matches) found.push(structuredClone(document))
    }
    return toFindResult(found as T[])
  }

  async tx (transaction: Tx): Promise<{ success: boolean, serverTime: number }> {
    this.transactions.push(transaction)
    const apply = transaction as TxApplyIf
    for (const condition of apply.match ?? []) {
      const found = await this.findAll(condition._class, condition.query, { showArchived: true })
      if (found.length === 0) return { success: false, serverTime: 0 }
    }
    if (this.commitsBeforeFailure !== undefined) {
      if (this.commitsBeforeFailure === 0) return { success: false, serverTime: 0 }
      this.commitsBeforeFailure--
    }
    for (const tx of apply.txes ?? [transaction]) {
      if (tx._class !== core.class.TxRemoveDoc) throw new Error(`Unexpected ${tx._class}`)
      this.remove(tx.objectId)
    }
    return { success: true, serverTime: 0 }
  }

  /** Mirrors the server cascade: removing a document removes what is still attached to it. */
  private remove (id: string): void {
    if (!this.stored.delete(id)) throw new Error(`Removed twice or missing: ${id}`)
    for (const related of this.triggers.get(id) ?? []) {
      if (this.stored.has(related)) this.remove(related)
    }
    for (const child of [...this.stored.values()]) {
      if (Reflect.get(child, 'attachedTo') === id && this.isDerived(child._class, core.class.AttachedDoc)) {
        this.remove(child._id)
      }
    }
  }

  operations (): TxOperations {
    return new TxOperations(this as unknown as Client, 'test-user' as PersonId)
  }
}

const REMOVED = [
  'att-1',
  'channel-a',
  'ctx-1',
  'ctx-2',
  'drawing-1',
  'inbox-1',
  'msg-1',
  'reaction-1',
  'ref-1',
  'reply-1',
  'saved-1',
  'update-1'
]
const RETAINED = ['channel-b', 'ctx-b', 'msg-b', 'task-1']

async function plan (client: WorkspaceClient, ids = 'channel-a'): ReturnType<typeof createChannelCleanupPlan> {
  return await createChannelCleanupPlan(client.operations(), WORKSPACE, parseChannelCleanupSelection(ids))
}

describe('Channel cleanup', () => {
  it('collects an archived channel with its content and dependents without writing', async () => {
    const client = new WorkspaceClient()
    const result = await plan(client)
    expect(result.issues).toEqual([])
    expect(result.removals.map((entry) => entry.id).sort((a, b) => a.localeCompare(b))).toEqual(REMOVED)
    expect(result.removals.at(-1)?.id).toBe('channel-a')
    expect(result.attachmentFiles).toEqual(['blob-1'])
    expect(result.channels).toEqual([{ id: 'channel-a', name: 'secret', archived: true, private: true, members: 1 }])
    expect(client.transactions).toHaveLength(0)
  })

  it('orders removals so children always come before their parents', async () => {
    const result = await plan(new WorkspaceClient())
    const depth = new Map<string, number>(result.removals.map((entry) => [entry.id, entry.depth]))
    for (const entry of result.removals) {
      if (entry.parent !== undefined) expect(depth.get(entry.id)).toBeGreaterThan(depth.get(entry.parent) ?? -1)
    }
    expect(depth.get('reaction-1')).toBeGreaterThan(depth.get('reply-1') ?? 0)
    expect(depth.get('reply-1')).toBeGreaterThan(depth.get('msg-1') ?? 0)
  })

  it('does not copy message content into the plan file', async () => {
    const result = await plan(new WorkspaceClient())
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('accepts the chat message deletion participant and blocks unknown ones', async () => {
    const client = new WorkspaceClient()
    expect((await plan(client)).issues).toEqual([])
    client.deletionParticipants.add(activity.class.Reaction)
    expect((await plan(client)).issues).toEqual([
      'Custom deletion participant for activity:class:Reaction: its cascade needs explicit support'
    ])
  })

  it('selects by exact name and reports missing, ambiguous and default channels', async () => {
    const client = new WorkspaceClient()
    expect(
      (
        await createChannelCleanupPlan(
          client.operations(),
          WORKSPACE,
          parseChannelCleanupSelection(undefined, 'secret')
        )
      ).issues
    ).toEqual([])
    client.add(
      doc('channel-c', chunter.class.Channel, core.space.Space, { name: 'secret', archived: false, members: [] })
    )
    client.add(doc('chunter:space:General', chunter.class.Channel, core.space.Space, { name: 'general', members: [] }))
    const result = await createChannelCleanupPlan(
      client.operations(),
      WORKSPACE,
      parseChannelCleanupSelection('missing,chunter:space:General', 'secret,nothing')
    )
    expect(result.issues.join('\n')).toContain('Channel missing was not found')
    expect(result.issues.join('\n')).toContain('Channel named "nothing" was not found')
    expect(result.issues.join('\n')).toContain('"secret" is ambiguous')
    expect(result.issues.join('\n')).toContain('default workspace channel')
  })

  describe('default channels', () => {
    const GENERAL = 'chunter:space:General'

    function withGeneral (): WorkspaceClient {
      const client = new WorkspaceClient()
      const general = doc(GENERAL, chunter.class.Channel, core.space.Space, {
        name: 'general',
        archived: false,
        private: false,
        members: ['user-1']
      })
      client.add(general)
      client.add(attached('msg-general', chunter.class.ChatMessage, GENERAL, general, 'messages', { message: SECRET }))
      return client
    }

    it('removes a default channel selected by ID only with the explicit option', async () => {
      const client = withGeneral()
      const ops = client.operations()
      const refused = await createChannelCleanupPlan(ops, WORKSPACE, parseChannelCleanupSelection(GENERAL))
      expect(refused.issues.join()).toContain('--allow-default-channels')
      const result = await createChannelCleanupPlan(
        ops,
        WORKSPACE,
        parseChannelCleanupSelection(GENERAL, undefined, true)
      )
      expect(result.issues).toEqual([])
      expect(result.selection).toEqual({ ids: [GENERAL], names: [], allowDefaultChannels: true })
      const saved = parseChannelCleanupPlan(JSON.parse(JSON.stringify(result)))
      expect(saved.selection.allowDefaultChannels).toBe(true)
      await applyChannelCleanupPlan(ops, WORKSPACE, saved, OPTIONS)
      expect(client.stored.has(GENERAL)).toBe(false)
      expect(client.stored.has('msg-general')).toBe(false)
      expect(client.stored.has('channel-a')).toBe(true)
    })

    it('keeps refusing a default channel selected by name', async () => {
      const result = await createChannelCleanupPlan(
        withGeneral().operations(),
        WORKSPACE,
        parseChannelCleanupSelection('chunter:space:Random', 'general', true)
      )
      expect(result.issues.join()).toContain(`${GENERAL} is a default workspace channel`)
    })

    it('rejects the option without a default channel ID and keeps old plan digests', async () => {
      expect(() => parseChannelCleanupSelection('channel-a', undefined, true)).toThrow('--allow-default-channels')
      expect(parseChannelCleanupSelection('channel-a')).toEqual({ ids: ['channel-a'], names: [] })
    })
  })

  it('removes everything through the transactor in batches and is idempotent', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const saved = parseChannelCleanupPlan(JSON.parse(JSON.stringify(await plan(client))))
    const result = await applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, batchSize: 2 })
    expect(result).toMatchObject({ alreadyApplied: false, removed: REMOVED.length })
    expect(result.batches).toBeGreaterThan(REMOVED.length / 2)
    for (const id of REMOVED) expect(client.stored.has(id)).toBe(false)
    for (const id of RETAINED) expect(client.stored.has(id)).toBe(true)
    const count = client.transactions.length
    expect(await applyChannelCleanupPlan(ops, WORKSPACE, saved, OPTIONS)).toEqual({
      alreadyApplied: true,
      removed: 0,
      removedByServer: 0,
      batches: 0
    })
    expect(client.transactions).toHaveLength(count)
  })

  it('skips planned records that server triggers already removed', async () => {
    const client = new WorkspaceClient()
    client.triggers.set('reaction-1', ['update-1', 'ctx-1'])
    const ops = client.operations()
    const saved = parseChannelCleanupPlan(await plan(client))
    const result = await applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, batchSize: 1 })
    expect(result).toMatchObject({ alreadyApplied: false, removedByServer: 2, removed: REMOVED.length - 2 })
    for (const id of REMOVED) expect(client.stored.has(id)).toBe(false)
    for (const id of RETAINED) expect(client.stored.has(id)).toBe(true)
  })

  it('blocks when retained data references removed data', async () => {
    const client = new WorkspaceClient()
    Object.assign(client.stored.get('task-1') ?? {}, { related: 'msg-1' })
    const result = await plan(client)
    expect(result.issues.join()).toContain('Retained document task-1')
    await expect(
      applyChannelCleanupPlan(client.operations(), WORKSPACE, parseChannelCleanupPlan(result), OPTIONS)
    ).rejects.toThrow('blocked')
    expect(client.transactions).toHaveLength(0)
  })

  it('blocks when a retained attachment shares a removed file', async () => {
    const client = new WorkspaceClient()
    const kept = client.stored.get('msg-b')
    if (kept === undefined) throw new Error('Missing fixture')
    client.add(attached('att-b', attachment.class.Attachment, 'channel-b', kept, 'attachments', { file: 'blob-1' }))
    const result = await plan(client)
    expect(result.issues.join()).toContain('Retained document att-b')
  })

  it('refuses data changed since the dry-run', async () => {
    const client = new WorkspaceClient()
    const saved = parseChannelCleanupPlan(await plan(client))
    Object.assign(client.stored.get('msg-1') ?? {}, { modifiedOn: 2 })
    await expect(applyChannelCleanupPlan(client.operations(), WORKSPACE, saved, OPTIONS)).rejects.toThrow(
      'changed since dry-run'
    )
    expect(client.transactions).toHaveLength(0)
  })

  it('stops after a failed batch and continues the same plan only with --resume', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const saved = parseChannelCleanupPlan(await plan(client))
    client.commitsBeforeFailure = 3
    await expect(applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, batchSize: 1 })).rejects.toThrow(
      '--resume'
    )
    expect(client.stored.has('channel-a')).toBe(true)
    client.commitsBeforeFailure = undefined
    await expect(applyChannelCleanupPlan(ops, WORKSPACE, saved, OPTIONS)).rejects.toThrow('partially applied')
    await expect(applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, resume: true })).resolves.toMatchObject({
      alreadyApplied: false
    })
    for (const id of REMOVED) expect(client.stored.has(id)).toBe(false)
  })

  it('refuses to resume when new data appeared in the channel', async () => {
    const client = new WorkspaceClient()
    const ops = client.operations()
    const saved = parseChannelCleanupPlan(await plan(client))
    client.commitsBeforeFailure = 1
    await expect(applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, batchSize: 1 })).rejects.toThrow()
    client.commitsBeforeFailure = undefined
    const channel = client.stored.get('channel-a')
    if (channel === undefined) throw new Error('Missing fixture')
    client.add(attached('msg-new', chunter.class.ChatMessage, 'channel-a', channel, 'messages'))
    await expect(applyChannelCleanupPlan(ops, WORKSPACE, saved, { ...OPTIONS, resume: true })).rejects.toThrow(
      'appeared'
    )
    expect(client.stored.has('msg-new')).toBe(true)
  })

  it.each(['workspace', 'maintenance', 'digest', 'batch'])('refuses an unsafe apply: %s', async (failure) => {
    const client = new WorkspaceClient()
    const saved = parseChannelCleanupPlan(await plan(client))
    if (failure === 'workspace') saved.workspaceUuid = 'other-workspace' as WorkspaceUuid
    if (failure === 'digest') saved.digest = '0'.repeat(64)
    await expect(
      applyChannelCleanupPlan(client.operations(), WORKSPACE, saved, {
        maintenanceConfirmed: failure !== 'maintenance',
        batchSize: failure === 'batch' ? 0 : undefined
      })
    ).rejects.toThrow()
    expect(client.transactions).toHaveLength(0)
  })

  it('rejects selections and plans of another kind', async () => {
    expect(() => parseChannelCleanupSelection()).toThrow('--ids or --names')
    const result = await plan(new WorkspaceClient())
    expect(() => parseChannelCleanupPlan({ ...result, kind: 'document-cleanup' })).toThrow()
    expect(() => parseChannelCleanupPlan({ ...result, removals: [] })).toThrow()
  })
})
