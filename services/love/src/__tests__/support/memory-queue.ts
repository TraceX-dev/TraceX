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

import type { MeasureContext, WorkspaceUuid } from '@hcengineering/core'
import type { ConsumerMessage, PlatformQueue } from '@hcengineering/server-core'

type Handler = Parameters<PlatformQueue['createConsumer']>[3]

/** A queue within the process: messages of a topic reach its consumers one after another. */
export class MemoryQueue implements PlatformQueue {
  private readonly handlers = new Map<string, Handler[]>()
  private tail: Promise<void> = Promise.resolve()

  getProducer: PlatformQueue['getProducer'] = (_ctx, topic) => ({
    send: async (ctx, workspace, messages) => {
      if (workspace === undefined) throw new Error('A message without a workspace')
      for (const value of messages) {
        this.tail = this.tail.then(async () => {
          await this.deliver(ctx, String(topic), workspace, value)
        })
      }
    },
    close: async () => {},
    getQueue: () => this
  })

  createConsumer: PlatformQueue['createConsumer'] = (_ctx, topic, _groupId, onMessage) => {
    const handlers = this.handlers.get(String(topic)) ?? []
    handlers.push(onMessage as Handler)
    this.handlers.set(String(topic), handlers)
    return { close: async () => {}, isConnected: () => true }
  }

  /** Wait until every message sent so far, and those sent while handling them, are handled. */
  async settle (): Promise<void> {
    let seen
    do {
      seen = this.tail
      await seen
    } while (seen !== this.tail)
  }

  createTopic = async (): Promise<void> => {}
  createTopics = async (): Promise<void> => {}
  deleteTopics = async (): Promise<void> => {}
  getClientId = (): string => 'test'
  shutdown = async (): Promise<void> => {}

  private async deliver (ctx: MeasureContext, topic: string, workspace: WorkspaceUuid, value: unknown): Promise<void> {
    const message: ConsumerMessage<unknown> = { workspace, value }
    for (const handler of this.handlers.get(topic) ?? []) {
      await handler(ctx, message, { pause: () => {}, heartbeat: async () => {} })
    }
  }
}
