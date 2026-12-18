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
  /** cached prompt blocks keyed by size; cleared on every memory write */
  private promptCache = new Map<string, string>()
  private fts = true
  private recallStmt: ReturnType<DatabaseSync['prepare']> | null = null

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
    // full-text index over memories, kept in sync by triggers
    try {
      const had = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memories_fts'").get()
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(content, category, content='memories', content_rowid='id', tokenize='unicode61');
        CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
          INSERT INTO memories_fts(rowid, content, category) VALUES (new.id, new.content, new.category);
        END;
        CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, category) VALUES ('delete', old.id, old.content, old.category);
        END;
        CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, category) VALUES ('delete', old.id, old.content, old.category);
          INSERT INTO memories_fts(rowid, content, category) VALUES (new.id, new.content, new.category);
        END;
      `)
      if (!had) this.db.exec("INSERT INTO memories_fts(memories_fts) VALUES ('rebuild')")
      this.recallStmt = this.db.prepare(
        'SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid WHERE memories_fts MATCH ? ORDER BY bm25(memories_fts) LIMIT ?'
      )
      // warm the index pages so the first real lookup is instant
      this.recallStmt.all('"luna"', 1)
    } catch {
      this.fts = false
    }
  }

  private touched(): void {
    this.promptCache.clear()
  }

  /** Memories relevant to some text: FTS5 keyword match (OR of words), best first. */
  recall(text: string, limit = 6): Memory[] {
    const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12)
    if (!words.length) return []
    if (this.fts && this.recallStmt) {
      const q = words.map((w) => `"${w}"*`).join(' OR ')
      return this.recallStmt.all(q, limit) as unknown as Memory[]
    }
    const like = words.map(() => 'lower(content) LIKE ?').join(' OR ')
    return this.db.prepare(`SELECT * FROM memories WHERE ${like} ORDER BY updated DESC LIMIT ?`).all(...words.map((w) => `%${w}%`), limit) as unknown as Memory[]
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
    this.touched()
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
    this.touched()
  }

  deleteMemory(id: number): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
    this.touched()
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
    const key = `${maxChars}:${today()}`
    const hit = this.promptCache.get(key)
    if (hit !== undefined) return hit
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
    const out = lines.join('\n')
    this.promptCache.set(key, out)
    return out
  }

  // ---------- daily summaries + meta ----------

  setDailySummary(day: string, summary: string): void {
    this.db
      .prepare(
        'INSERT INTO daily_summaries (day, summary, updated) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET summary = excluded.summary, updated = excluded.updated'
      )
      .run(day, summary, Date.now())
    this.touched()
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
