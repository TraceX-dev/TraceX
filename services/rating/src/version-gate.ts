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

import type { WorkspaceUuid } from '@hcengineering/core'

/**
 * Default delay before the version of a mismatched workspace is requested again.
 */
export const versionRecheckInterval = 30 * 1000

/**
 * Thrown when the workspace model version differs from the one supported by the service.
 */
export class WorkspaceVersionMismatchError extends Error {
  constructor (
    readonly workspace: WorkspaceUuid,
    readonly version: string,
    readonly supportedVersion: string
  ) {
    super(`Workspace ${workspace} version ${version} is not supported, expected ${supportedVersion}`)
    this.name = 'WorkspaceVersionMismatchError'
  }
}

/**
 * Tracks workspaces whose model version is not supported by the rating service.
 * Same approach as in the fulltext service (pods/fulltext/src/version-gate.ts), keep them in sync.
 *
 * Queue topics are consumed sequentially, so waiting for such a workspace would stall processing of every
 * other workspace. Instead their messages are skipped, and the workspace is remembered as needing a full
 * recalculation once it becomes compatible, so skipped changes are not lost.
 */
export class WorkspaceVersionGate {
  private readonly mismatched = new Map<WorkspaceUuid, { checkedOn: number, version: string }>()
  private readonly deferred = new Set<WorkspaceUuid>()

  constructor (
    private readonly recheckInterval: number = versionRecheckInterval,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Mismatched version was observed recently, so the workspace can be skipped without asking accounts again.
   */
  isBlocked (workspace: WorkspaceUuid): boolean {
    const info = this.mismatched.get(workspace)
    if (info === undefined) return false
    // After the interval the version is requested again; the entry is kept to not report the same mismatch twice
    return this.now() - info.checkedOn < this.recheckInterval
  }

  /**
   * Remember a mismatched version.
   * @returns true when the mismatch is new or the version has changed, so it is worth reporting.
   */
  markMismatch (workspace: WorkspaceUuid, version: string): boolean {
    const previous = this.mismatched.get(workspace)
    this.mismatched.set(workspace, { checkedOn: this.now(), version })
    return previous?.version !== version
  }

  /**
   * A change of the workspace was skipped, so a full recalculation is required once the workspace is compatible.
   * Should be called only for skipped changes: read requests do not make the stored data stale.
   */
  noteSkipped (workspace: WorkspaceUuid): void {
    if (this.mismatched.has(workspace)) {
      this.deferred.add(workspace)
    }
  }

  /**
   * Check the version again on the next message (e.g. after an upgrade).
   */
  reset (workspace: WorkspaceUuid): void {
    const info = this.mismatched.get(workspace)
    if (info !== undefined) {
      info.checkedOn = Number.NEGATIVE_INFINITY
    }
  }

  /**
   * Workspace is compatible again.
   * @returns true if some of its changes were skipped and a full recalculation is required.
   */
  markCompatible (workspace: WorkspaceUuid): boolean {
    this.mismatched.delete(workspace)
    return this.takeDeferred(workspace)
  }

  /**
   * Take the pending recalculation request, e.g. when a full recalculation is already scheduled.
   */
  takeDeferred (workspace: WorkspaceUuid): boolean {
    return this.deferred.delete(workspace)
  }
}
