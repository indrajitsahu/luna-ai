// Local long-term memory on SQLite (node:sqlite, built into Electron's Node runtime).
import { DatabaseSync } from 'node:sqlite'

export interface Turn {
  id: number
  session: string
  role: 'user' | 'luna'
  text: string
  ts: number
}

export interface Memory {
  id: number
  category: string
  content: string
  created: number
  updated: number
}

export const MEMORY_CATEGORIES = ['personal', 'preferences', 'coding', 'projects', 'habits', 'jokes', 'other'] as const

export interface HygieneResult {
  add?: { category: string; content: string }[]
  update?: { id: number; content: string; category?: string }[]
  delete?: number[]
  daily_summary?: string
}

export class MemoryStore {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS conversations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session TEXT NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        ts INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS conversations_ts ON conversations(ts);
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS daily_summaries (
        day TEXT PRIMARY KEY,
        summary TEXT NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
  }

  close(): void {
    this.db.close()
  }

  // ---------- conversations ----------

  addTurn(session: string, role: 'user' | 'luna', text: string, ts = Date.now()): void {
    const t = text.trim()
    if (!t) return
    this.db.prepare('INSERT INTO conversations (session, role, text, ts) VALUES (?, ?, ?, ?)').run(session, role, t, ts)
  }

  recentTurns(limit = 20): Turn[] {
    const rows = this.db
      .prepare('SELECT * FROM conversations ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as Turn[]
    return rows.reverse()
  }

  turnsSince(ts: number): Turn[] {
    return this.db.prepare('SELECT * FROM conversations WHERE ts > ? ORDER BY id').all(ts) as unknown as Turn[]
  }

  pruneConversations(keep = 1000): void {
    this.db
      .prepare('DELETE FROM conversations WHERE id NOT IN (SELECT id FROM conversations ORDER BY id DESC LIMIT ?)')
      .run(keep)
  }

  // ---------- memories ----------

  listMemories(): Memory[] {
    return this.db.prepare('SELECT * FROM memories ORDER BY category, updated DESC').all() as unknown as Memory[]
  }

  addMemory(category: string, content: string): Memory {
    const now = Date.now()
    const c = content.trim()
    const existing = this.db
      .prepare('SELECT * FROM memories WHERE lower(content) = lower(?)')
      .get(c) as unknown as Memory | undefined
    if (existing) return existing
    const r = this.db
      .prepare('INSERT INTO memories (category, content, created, updated) VALUES (?, ?, ?, ?)')
      .run(normCategory(category), c, now, now)
    return this.getMemory(Number(r.lastInsertRowid))!
  }

  getMemory(id: number): Memory | undefined {
    return this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as unknown as Memory | undefined
  }

  updateMemory(id: number, content: string, category?: string): void {
    const m = this.getMemory(id)
    if (!m) return
    this.db
      .prepare('UPDATE memories SET content = ?, category = ?, updated = ? WHERE id = ?')
      .run(content.trim(), normCategory(category ?? m.category), Date.now(), id)
  }

  deleteMemory(id: number): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
  }

  applyHygiene(r: HygieneResult, day = today()): void {
    this.db.exec('BEGIN')
    try {
      for (const id of r.delete ?? []) if (Number.isFinite(id)) this.deleteMemory(Number(id))
      for (const u of r.update ?? []) if (u && Number.isFinite(u.id) && u.content) this.updateMemory(Number(u.id), u.content, u.category)
      for (const a of r.add ?? []) if (a?.content) this.addMemory(a.category ?? 'other', a.content)
      if (r.daily_summary?.trim()) this.setDailySummary(day, r.daily_summary.trim())
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** Compact memory block for the live system prompt, capped by characters (~4 chars per token). */
  memoryPrompt(maxChars = 3000): string {
    const lines: string[] = []
    let used = 0
    const mems = this.db.prepare('SELECT * FROM memories ORDER BY updated DESC').all() as unknown as Memory[]
    for (const m of mems) {
      const line = `- [${m.category}] ${m.content}`
      if (used + line.length + 1 > maxChars) break
      lines.push(line)
      used += line.length + 1
    }
    const summary = this.getDailySummary(today())
    if (summary && used + summary.length + 20 < maxChars) lines.push(`Today so far: ${summary}`)
    return lines.join('\n')
  }

  // ---------- daily summaries + meta ----------

  setDailySummary(day: string, summary: string): void {
    this.db
      .prepare(
        'INSERT INTO daily_summaries (day, summary, updated) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET summary = excluded.summary, updated = excluded.updated'
      )
      .run(day, summary, Date.now())
  }

  getDailySummary(day: string): string | undefined {
    const r = this.db.prepare('SELECT summary FROM daily_summaries WHERE day = ?').get(day) as { summary: string } | undefined
    return r?.summary
  }

  getMeta(key: string): string | undefined {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
    return r?.value
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }
}

function normCategory(c: string): string {
  const k = c.toLowerCase().trim()
  return (MEMORY_CATEGORIES as readonly string[]).includes(k) ? k : 'other'
}

export function today(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
