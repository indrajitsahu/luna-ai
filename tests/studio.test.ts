import { describe, expect, it } from 'vitest'
import { findNode, nextPosition, toMermaid } from '../src/main/studio'
import type { Diagram } from '../src/shared/types'

const d: Diagram = {
  nodes: [
    { id: 'a1', label: 'Web App', type: 'Client', color: '#34d399', x: 0, y: 0, z: 0 },
    { id: 'b2', label: 'Auth Service', type: 'Service', color: '#5ae8ff', x: 1, y: 0, z: 0 },
    { id: 'c3', label: 'Users DB', type: 'Database', color: '#a78bfa', x: 2, y: 0, z: 0 }
  ],
  edges: [
    { id: 'e1', from: 'a1', to: 'b2', label: 'login' },
    { id: 'e2', from: 'b2', to: 'c3' }
  ]
}

describe('studio helpers', () => {
  it('exports Mermaid with typed shapes', () => {
    const m = toMermaid(d)
    expect(m.startsWith('graph LR')).toBe(true)
    expect(m).toContain('n_a1(["Web App"])')
    expect(m).toContain('n_c3[("Users DB")]')
    expect(m).toContain('n_a1 -->|login| n_b2')
    expect(m).toContain('n_b2 --> n_c3')
  })

  it('finds nodes by id, exact label or partial label', () => {
    expect(findNode(d, 'c3')?.label).toBe('Users DB')
    expect(findNode(d, 'auth service')?.id).toBe('b2')
    expect(findNode(d, 'auth')?.id).toBe('b2')
    expect(findNode(d, 'nope')).toBeUndefined()
  })

  it('lays out new nodes on a grid without overlap', () => {
    const ps = Array.from({ length: 8 }, (_, i) => nextPosition(i))
    expect(new Set(ps.map((p) => `${p.x},${p.y}`)).size).toBe(8)
  })
})
