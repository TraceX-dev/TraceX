import { type DocCreateExtensionState } from '../../types'

/**
 * True if any of the create extensions marks its state as invalid
 */
export function hasInvalidState (states: Iterable<DocCreateExtensionState | undefined>): boolean {
  for (const state of states) {
    if (state?.invalid === true) return true
  }
  return false
}
