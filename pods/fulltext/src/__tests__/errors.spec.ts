import { isFulltextUnavailable } from '../errors'

describe('isFulltextUnavailable', () => {
  const connection = Object.assign(new Error('connect ECONNREFUSED'), { name: 'ConnectionError' })

  it('detects connection errors', () => {
    expect(isFulltextUnavailable(connection)).toBe(true)
    expect(isFulltextUnavailable(Object.assign(new Error('no nodes'), { name: 'NoLivingConnectionsError' }))).toBe(true)
  })

  it('detects connection errors wrapped as a cause', () => {
    expect(isFulltextUnavailable(Object.assign(new Error('push failed'), { cause: connection }))).toBe(true)
  })

  it('does not treat other errors as an outage', () => {
    expect(isFulltextUnavailable(new Error('mapping conflict'))).toBe(false)
    expect(isFulltextUnavailable(Object.assign(new Error('bad request'), { name: 'ResponseError' }))).toBe(false)
    expect(isFulltextUnavailable(undefined)).toBe(false)
  })
})
