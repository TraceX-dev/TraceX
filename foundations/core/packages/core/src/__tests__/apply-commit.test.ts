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

import core, { type Client, type PersonId, type Tx, type TxResult, TxOperations } from '..'

function makeOps (result: TxResult): { ops: TxOperations, sent: Tx[] } {
  const sent: Tx[] = []
  const client = {
    getHierarchy: () => ({ isDerived: () => false, findDomain: () => undefined }),
    getModel: () => undefined,
    tx: async (tx: Tx): Promise<TxResult> => {
      sent.push(tx)
      return result
    }
  } as unknown as Client
  return { ops: new TxOperations(client, 'test:user' as PersonId), sent }
}

describe('ApplyOperations.commit', () => {
  it('sends a single transaction without an apply and reports its success', async () => {
    const { ops, sent } = makeOps({})
    const apply = ops.apply('scope')
    await apply.createDoc(core.class.Space, core.space.Space, {} as any)
    expect((await apply.commit()).result).toBe(true)
    expect(sent.map((tx) => tx._class)).toEqual([core.class.TxCreateDoc])
  })

  it('reports a single transaction rejected by a client middleware', async () => {
    const { ops } = makeOps({ success: false })
    const apply = ops.apply('scope')
    await apply.createDoc(core.class.Space, core.space.Space, {} as any)
    expect((await apply.commit()).result).toBe(false)
  })

  it('reports a rejected apply', async () => {
    const { ops, sent } = makeOps({ success: false })
    const apply = ops.apply('scope')
    await apply.createDoc(core.class.Space, core.space.Space, {} as any)
    await apply.createDoc(core.class.Space, core.space.Space, {} as any)
    expect((await apply.commit()).result).toBe(false)
    expect(sent.map((tx) => tx._class)).toEqual([core.class.TxApplyIf])
  })
})
