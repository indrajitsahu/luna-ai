import { useEffect, useState } from 'react'
import { marked } from 'marked'
import type { DocFile, DocPayload } from '@shared/types'
import { btn } from './ui'

function stripActive(html: string): string {
  return html.replace(/<(script|iframe|object|embed)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+\s*=\s*(".*?"|'.*?'|[^\s>]+)/gi, '')
}

const kindOf = (p: string): DocPayload['kind'] => (/\.html?$/i.test(p) ? 'html' : /\.txt$/i.test(p) ? 'txt' : 'md')

export function DocsTab({ doc }: { doc: DocPayload | null }) {
  const [dir, setDir] = useState('')
  const [files, setFiles] = useState<DocFile[]>([])
  const [open, setOpen] = useState<DocPayload | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [newTitle, setNewTitle] = useState<string | null>(null)

  const refresh = (): void =>
    void window.luna.docs.list().then((r) => {
      setDir(r.dir)
      setFiles(r.files)
    })

  useEffect(() => {
    refresh()
    return window.luna.docs.onChanged(refresh)
  }, [])

  useEffect(() => {
    if (doc) {
      setOpen(doc)
      setDraft(null)
    }
  }, [doc])

  const openFile = async (f: DocFile): Promise<void> => {
    const r = await window.luna.docs.read(f.path)
    if (r.ok) {
      setOpen({ path: f.path, content: String(r.content), kind: kindOf(f.path) })
      setDraft(null)
      setMsg('')
    } else setMsg(String(r.error))
  }

  const save = async (): Promise<void> => {
    if (!open || draft === null) return
    const r = await window.luna.docs.save(open.path, draft)
    if (r.ok) {
      setOpen({ ...open, content: draft })
      setDraft(null)
      setMsg('Saved')
    } else setMsg(String(r.error))
  }

  const create = async (): Promise<void> => {
    const title = (newTitle ?? '').trim() || 'Untitled'
    const r = await window.luna.docs.create(title)
    setNewTitle(null)
    if (!r.ok) return setMsg(String(r.error))
    setOpen({ path: String(r.path), content: `# ${title}\n\n`, kind: 'md' })
    setDraft(`# ${title}\n\n`)
  }

  if (open) {
    const editing = draft !== null
    return (
      <div className="flex h-full flex-col p-3">
        <div className="mb-2 flex items-center gap-1.5">
          <button className={btn} onClick={() => (setOpen(null), setDraft(null), setMsg(''))}>
            &lt; All docs
          </button>
          <span className="min-w-0 flex-1 truncate text-xs text-zinc-500" title={open.path}>
            {open.path.split(/[\\/]/).pop()}
            {msg && <span className="ml-2 text-emerald-400">{msg}</span>}
          </span>
          {editing ? (
            <>
              <button className={btn} onClick={() => void save()}>
                Save
              </button>
              <button className={btn} onClick={() => setDraft(null)}>
                Cancel
              </button>
            </>
          ) : (
            open.path && (
              <button className={btn} onClick={() => (setDraft(open.content), setMsg(''))}>
                Edit
              </button>
            )
          )}
        </div>
        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.ctrlKey && e.key === 's' && (e.preventDefault(), void save())}
            spellCheck={false}
            autoFocus
            className="scroll-thin flex-1 resize-none rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-xs text-zinc-200 outline-none focus:border-luna/40"
          />
        ) : open.kind === 'html' ? (
          <iframe sandbox="" srcDoc={open.content} className="flex-1 rounded-xl border border-white/10 bg-white" title="document" />
        ) : open.kind === 'txt' ? (
          <pre className="scroll-thin flex-1 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-xs">{open.content}</pre>
        ) : (
          <div
            className="doc scroll-thin flex-1 overflow-auto rounded-xl border border-white/10 bg-black/40 p-4 text-sm leading-relaxed"
            dangerouslySetInnerHTML={{ __html: stripActive(marked.parse(open.content || '*Empty document.*', { async: false })) }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col p-3">
      <div className="mb-2 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500" title={dir}>
          {dir}
        </span>
        <button className={btn} onClick={() => setNewTitle('')}>
          + New Doc
        </button>
        <button className={btn} onClick={() => window.luna.docs.openFolder()}>
          Open Folder
        </button>
      </div>
      {newTitle !== null && (
        <div className="mb-2 flex gap-1.5">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => (e.key === 'Enter' ? void create() : e.key === 'Escape' && setNewTitle(null))}
            placeholder="Document title"
            autoFocus
            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-sm outline-none focus:border-luna/50"
          />
          <button className={btn} onClick={() => void create()}>
            Create
          </button>
        </div>
      )}
      {msg && <div className="mb-2 text-[11px] text-red-300">{msg}</div>}
      <div className="scroll-thin flex-1 space-y-1 overflow-y-auto">
        {files.map((f) => (
          <button
            key={f.path}
            onClick={() => void openFile(f)}
            className="flex w-full items-center gap-2 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-left text-sm hover:border-luna/30 hover:bg-white/[0.06]"
          >
            <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">{f.name.split('.').pop()}</span>
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="shrink-0 text-[10px] text-zinc-500">{new Date(f.mtime).toLocaleDateString()}</span>
          </button>
        ))}
        {!files.length && (
          <div className="pt-10 text-center text-xs leading-relaxed text-zinc-500">
            No documents yet.
            <br />
            Click <b>+ New Doc</b>, or ask Luna: <i>"Write a doc about..."</i>
          </div>
        )}
      </div>
    </div>
  )
}
