import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MemoryStore } from '../src/memory/store'
import { hygienePrompt, parseHygiene } from '../src/memory/hygiene'

const dirs: string[] = []
function fresh(): { store: MemoryStore; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-mem-'))
  dirs.push(dir)
  const file = path.join(dir, 'm.db')
  return { store: new MemoryStore(file), file }
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('MemoryStore', () => {
  it('persists conversations and memories across reopen', () => {
    const { store, file } = fresh()
    store.addTurn('s1', 'user', 'I love masala dosa')
    store.addTurn('s1', 'luna', 'Noted!')
    store.addMemory('preferences', 'Loves masala dosa')
    store.setDailySummary('2026-12-18', 'Talked about food.')
    store.close()

    const again = new MemoryStore(file)
    expect(again.recentTurns(10).map((t) => t.text)).toEqual(['I love masala dosa', 'Noted!'])
    expect(again.listMemories()[0].content).toBe('Loves masala dosa')
    expect(again.getDailySummary('2026-12-18')).toBe('Talked about food.')
    again.close()
  })

  it('deduplicates memories case-insensitively', () => {
    const { store } = fresh()
    const a = store.addMemory('coding', 'Uses TypeScript')
    const b = store.addMemory('coding', 'uses typescript')
    expect(b.id).toBe(a.id)
    expect(store.listMemories()).toHaveLength(1)
    store.close()
  })

  it('applies hygiene results atomically', () => {
    const { store } = fresh()
    const keep = store.addMemory('personal', 'Lives in Pune')
    const drop = store.addMemory('other', 'temporary thing')
    store.applyHygiene({
      add: [{ category: 'projects', content: 'Building Luna desktop pet' }],
      update: [{ id: keep.id, content: 'Lives in Bengaluru (moved from Pune)' }],
      delete: [drop.id],
      daily_summary: 'Worked on Luna.'
    }, '2026-12-18')
    const list = store.listMemories().map((m) => m.content).sort()
    expect(list).toEqual(['Building Luna desktop pet', 'Lives in Bengaluru (moved from Pune)'])
    expect(store.getDailySummary('2026-12-18')).toBe('Worked on Luna.')
    store.close()
  })

  it('keeps the memory prompt within budget', () => {
    const { store } = fresh()
    for (let i = 0; i < 300; i++) store.addMemory('other', `fact number ${i} ${'x'.repeat(40)}`)
    expect(store.memoryPrompt(3000).length).toBeLessThanOrEqual(3000)
    store.close()
  })
})

describe('hygiene parsing', () => {
  it('parses and sanitises model output', () => {
    const r = parseHygiene('```json\n{"add":[{"category":"habits","content":"Codes late at night"},{"bad":1}],"update":[{"id":"2","content":"x"}],"delete":[3,"4"],"daily_summary":"ok"}\n```')
    expect(r.add).toHaveLength(1)
    expect(r.update).toHaveLength(0)
    expect(r.delete).toEqual([3])
    expect(r.daily_summary).toBe('ok')
  })

  it('builds a prompt containing memories and turns', () => {
    const p = hygienePrompt(
      [{ id: 1, category: 'personal', content: 'Name is Indra', created: 0, updated: 0 }],
      [{ id: 1, session: 's', role: 'user', text: 'call me Indra', ts: 0 }]
    )
    expect(p).toContain('Name is Indra')
    expect(p).toContain('call me Indra')
  })
})
