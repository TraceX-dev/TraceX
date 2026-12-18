import type { WorkspaceUuid } from '@hcengineering/core'
import { WorkspaceVersionGate } from '../version-gate'

const ws = 'ws-1' as WorkspaceUuid
const other = 'ws-2' as WorkspaceUuid

describe('WorkspaceVersionGate', () => {
  let time = 0
  const gate = (): WorkspaceVersionGate => new WorkspaceVersionGate(1000, () => time)

  beforeEach(() => {
    time = 0
  })

  it('does not block unknown workspaces', () => {
    const g = gate()
    expect(g.isBlocked(ws)).toBe(false)
    expect(g.markCompatible(ws)).toBe(false)
  })

  it('blocks a mismatched workspace only until the recheck interval', () => {
    const g = gate()
    expect(g.markMismatch(ws, '0.7.580')).toBe(true)
    expect(g.isBlocked(ws)).toBe(true)
    expect(g.isBlocked(other)).toBe(false)
    time = 999
    expect(g.isBlocked(ws)).toBe(true)
    time = 1000
    expect(g.isBlocked(ws)).toBe(false)
  })

  it('reports a mismatch once per version', () => {
    const g = gate()
    expect(g.markMismatch(ws, '0.7.580')).toBe(true)
    expect(g.markMismatch(ws, '0.7.580')).toBe(false)
    expect(g.markMismatch(ws, '0.7.581')).toBe(true)
  })

  it('does not report the same mismatch again after a recheck', () => {
    const g = gate()
    expect(g.markMismatch(ws, '0.7.580')).toBe(true)
    time = 1000
    expect(g.isBlocked(ws)).toBe(false)
    expect(g.markMismatch(ws, '0.7.580')).toBe(false)
    expect(g.isBlocked(ws)).toBe(true)
  })

  it('requests a single reindex when a workspace with skipped changes becomes compatible', () => {
    const g = gate()
    g.markMismatch(ws, '0.7.580')
    g.noteSkipped(ws)
    expect(g.markCompatible(ws)).toBe(true)
    expect(g.isBlocked(ws)).toBe(false)
    expect(g.markCompatible(ws)).toBe(false)
  })

  it('does not request a reindex when nothing was skipped', () => {
    const g = gate()
    g.markMismatch(ws, '0.7.580')
    expect(g.isBlocked(ws)).toBe(true)
    expect(g.markCompatible(ws)).toBe(false)
  })

  it('ignores skips of workspaces without a mismatch', () => {
    const g = gate()
    g.noteSkipped(ws)
    expect(g.takeDeferred(ws)).toBe(false)
  })

  it('reset forces a recheck but keeps the pending reindex', () => {
    const g = gate()
    g.markMismatch(ws, '0.7.580')
    g.noteSkipped(ws)
    g.reset(ws)
    expect(g.isBlocked(ws)).toBe(false)
    g.noteSkipped(ws)
    expect(g.takeDeferred(ws)).toBe(true)
    expect(g.takeDeferred(ws)).toBe(false)
  })
})
