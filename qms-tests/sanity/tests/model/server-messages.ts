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

import { type Page } from '@playwright/test'

/**
 * Delays the messages the server sends to a page, so the page keeps showing outdated data.
 * Nothing is lost: the messages are delivered in the same order on `release`.
 */
export class ServerMessages {
  private held: Array<() => void> | undefined

  /** Must be called before the page is opened: only new connections are intercepted. */
  static async intercept (page: Page): Promise<ServerMessages> {
    const messages = new ServerMessages()
    await page.routeWebSocket(/.*/, (socket) => {
      const server = socket.connectToServer()
      server.onMessage((message) => {
        if (messages.held !== undefined) {
          messages.held.push(() => {
            socket.send(message)
          })
        } else {
          socket.send(message)
        }
      })
    })
    return messages
  }

  hold (): void {
    this.held ??= []
  }

  release (): void {
    const held = this.held ?? []
    this.held = undefined
    for (const send of held) send()
  }
}
