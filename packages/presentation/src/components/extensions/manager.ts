import {
  SortingOrder,
  type Class,
  type Doc,
  type DocData,
  type Ref,
  type Space,
  type TxOperations
} from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'
import { onDestroy } from 'svelte'
import { get, writable, type Writable } from 'svelte/store'
import { type LiveQuery } from '../..'
import presentation from '../../plugin'
import { type DocCreatePhase, type DocCreateExtension, type DocCreateExtensionState } from '../../types'
import { hasInvalidState } from './state'
import { createQuery } from '../../utils'

export class DocCreateExtensionManager {
  query: LiveQuery
  _extensions: DocCreateExtension[] = []
  extensions: Writable<DocCreateExtension[]> = writable([])
  states = new Map<Ref<DocCreateExtension>, Writable<DocCreateExtensionState>>()
  /**
   * True while any extension sets `invalid` in its state (see DocCreateExtensionState)
   */
  invalid: Writable<boolean> = writable(false)
  private readonly stateUnsubscribers: Array<() => void> = []

  static create (_class: Ref<Class<Doc>>): DocCreateExtensionManager {
    const mgr = new DocCreateExtensionManager(_class)
    onDestroy(() => {
      mgr.close()
    })
    return mgr
  }

  getState (ref: Ref<DocCreateExtension>): Writable<DocCreateExtensionState> {
    let state = this.states.get(ref)
    if (state === undefined) {
      state = writable({})
      this.states.set(ref, state)
      this.stateUnsubscribers.push(
        state.subscribe(() => {
          this.updateInvalid()
        })
      )
    }
    return state
  }

  isValid (): boolean {
    return !hasInvalidState(Array.from(this.states.values(), (state) => get(state)))
  }

  private updateInvalid (): void {
    const invalid = !this.isValid()
    if (get(this.invalid) !== invalid) this.invalid.set(invalid)
  }

  private constructor (readonly _class: Ref<Class<Doc>>) {
    this.query = createQuery()
    this.query.query(
      presentation.class.DocCreateExtension,
      { ofClass: _class },
      (res) => {
        this._extensions = res
        this.extensions.set(res)
      },
      { sort: { ofClass: SortingOrder.Ascending } }
    )
  }

  async commit (
    ops: TxOperations,
    docId: Ref<Doc>,
    space: Space,
    data: DocData<Doc>,
    phase: DocCreatePhase
  ): Promise<void> {
    for (const e of this._extensions) {
      const state = get(this.getState(e._id))
      const applyOp = await getResource(e.apply)
      await applyOp?.(ops, docId, space, data, state, phase)
    }
  }

  async getAnalyticsProps (space: Space, data: DocData<Doc>): Promise<Record<string, string>> {
    let result: Record<string, string> = {}
    for (const e of this._extensions) {
      if (e.getAnalyticsProps === undefined) continue
      const state = get(this.getState(e._id))
      const fn = await getResource(e.getAnalyticsProps)
      const props = fn?.(space, data, state)

      result = { ...result, ...props }
    }

    return result
  }

  close (): void {
    this.query.unsubscribe()
    for (const unsubscribe of this.stateUnsubscribers) unsubscribe()
    this.stateUnsubscribers.length = 0
  }
}
