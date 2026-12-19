import { hasInvalidState } from '../components/extensions/state'

describe('hasInvalidState', () => {
  it('is valid without extensions', () => {
    expect(hasInvalidState([])).toBe(false)
  })

  it('is valid when no state is marked invalid', () => {
    expect(hasInvalidState([{}, { invalid: false, room: 'r' }])).toBe(false)
  })

  it('is invalid when any state is marked invalid', () => {
    expect(hasInvalidState([{}, { invalid: true }])).toBe(true)
  })

  it('ignores values other than true', () => {
    expect(hasInvalidState([{ invalid: undefined }, undefined])).toBe(false)
  })
})
