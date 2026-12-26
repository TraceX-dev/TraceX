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

import type { Ref, Space, Timestamp, UserGroup } from '@hcengineering/core'

/**
 * Writes the groups bound to spaces. Requests for one space are written one by one and the last one wins, so a quick
 * change of mind is not lost while the previous write is in progress.
 */
export class SpaceGroupsWriter {
  private readonly requested = new Map<Ref<Space>, Array<Ref<UserGroup>>>()
  private readonly savedOn = new Map<Ref<Space>, Timestamp>()
  private readonly writing = new Set<Ref<Space>>()

  /**
   * @param save - writes groups and returns `modifiedOn` of the written space, undefined when it is not readable
   * @param onChange - called when the result of `apply` could change
   */
  constructor (
    private readonly save: (space: Space, groups: Array<Ref<UserGroup>>) => Promise<Timestamp | undefined>,
    private readonly onChange: () => void
  ) {}

  /** Replaces groups of loaded spaces with the requested ones until the loaded spaces include the written change. */
  apply (loaded: Space[]): Space[] {
    this.forgetConfirmed(loaded)
    return loaded.map((space) => {
      const groups = this.requested.get(space._id)
      return groups === undefined ? space : { ...space, groups }
    })
  }

  /** Rejects when the write failed; the request is dropped then, so `apply` returns the loaded groups again. */
  async request (space: Space, groups: Array<Ref<UserGroup>>): Promise<void> {
    this.requested.set(space._id, groups)
    this.onChange()
    if (this.writing.has(space._id)) return

    this.writing.add(space._id)
    try {
      await this.writeRequested(space)
    } catch (error) {
      this.forget(space._id)
      throw error
    } finally {
      this.writing.delete(space._id)
      this.onChange()
    }
  }

  private async writeRequested (space: Space): Promise<void> {
    let groups = this.requested.get(space._id)
    while (groups !== undefined) {
      const savedOn = await this.save(space, groups)
      const next = this.requested.get(space._id)
      if (next === groups) {
        if (savedOn === undefined) this.forget(space._id)
        else this.savedOn.set(space._id, savedOn)
        return
      }
      groups = next
    }
  }

  private forgetConfirmed (loaded: Space[]): void {
    const modifiedOn = new Map(loaded.map((space) => [space._id, space.modifiedOn]))
    for (const _id of [...this.requested.keys()]) {
      if (this.writing.has(_id)) continue
      const loadedOn = modifiedOn.get(_id)
      const savedOn = this.savedOn.get(_id)
      if (loadedOn === undefined || savedOn === undefined || loadedOn >= savedOn) this.forget(_id)
    }
  }

  private forget (_id: Ref<Space>): void {
    this.requested.delete(_id)
    this.savedOn.delete(_id)
  }
}
