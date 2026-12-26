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

import core, { type Ref, type Space, type UserGroup } from '@hcengineering/core'
import { SpaceGroupsWriter } from '../space-groups-writer'

const G1 = 'group-1' as Ref<UserGroup>
const G2 = 'group-2' as Ref<UserGroup>

function space (groups: Array<Ref<UserGroup>>, modifiedOn: number): Space {
  const value: Space = {
    _id: 'space' as Ref<Space>,
    _class: core.class.Space,
    space: core.space.Space,
    modifiedOn,
    modifiedBy: core.account.System,
    name: 'space',
    description: '',
    private: false,
    archived: false,
    members: [],
    groups
  }
  return value
}

interface PendingSave {
  groups: Array<Ref<UserGroup>>
  resolve: (modifiedOn: number | undefined) => void
  reject: (error: Error) => void
}

function createWriter (): { writer: SpaceGroupsWriter, saves: PendingSave[] } {
  const saves: PendingSave[] = []
  const writer = new SpaceGroupsWriter(
    async (_space, groups) =>
      await new Promise<number | undefined>((resolve, reject) => {
        saves.push({ groups, resolve, reject })
      }),
    () => {}
  )
  return { writer, saves }
}

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('space-groups-writer', () => {
  it('writes the last request made during a write', async () => {
    const { writer, saves } = createWriter()
    const loaded = space([], 1)
    const first = writer.request(loaded, [G1])
    await writer.request(loaded, [G2])
    await writer.request(loaded, [])
    expect(saves.map((it) => it.groups)).toEqual([[G1]])

    saves[0].resolve(2)
    await flush()
    expect(saves.map((it) => it.groups)).toEqual([[G1], []])

    saves[1].resolve(3)
    await first
    expect(writer.apply([space([G1], 2)])[0].groups).toEqual([])
    expect(writer.apply([space([], 3)])[0].groups).toEqual([])
  })

  it('keeps the requested groups until the loaded space is as new as the written one', async () => {
    const { writer, saves } = createWriter()
    const request = writer.request(space([], 1), [G1])
    expect(writer.apply([space([], 1)])[0].groups).toEqual([G1])

    saves[0].resolve(2)
    await request
    expect(writer.apply([space([], 1)])[0].groups).toEqual([G1])
    expect(writer.apply([space([G1, G2], 2)])[0].groups).toEqual([G1, G2])
    expect(writer.apply([space([G2], 3)])[0].groups).toEqual([G2])
  })

  it('returns to the loaded groups when the write fails', async () => {
    const { writer, saves } = createWriter()
    const request = writer.request(space([], 1), [G1])
    const failure = request.then(
      () => undefined,
      (error: Error) => error.message
    )
    saves[0].reject(new Error('forbidden'))
    expect(await failure).toEqual('forbidden')
    expect(writer.apply([space([], 1)])[0].groups).toEqual([])
  })

  it('returns to the loaded groups when the space is not readable after the write', async () => {
    const { writer, saves } = createWriter()
    const request = writer.request(space([], 1), [G1])
    saves[0].resolve(undefined)
    await request
    expect(writer.apply([space([], 1)])[0].groups).toEqual([])
  })
})
