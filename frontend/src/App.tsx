import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlignLeft,
  ArrowUp,
  Check,
  ChevronDown,
  CircleHelp,
  CloudUpload,
  Columns2,
  Files,
  Lightbulb,
  LoaderCircle,
  MessageSquare,
  Moon,
  PanelLeft,
  Paperclip,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react'
import { ask, get, remove, upload, type Chat, type Passage, type Turn, type Workspace } from './api'
import { Dialog, Exchange, Preview } from './Chat'
import Landscape from './Landscape'

const suggestions = [
  { icon: AlignLeft, label: 'Summarize', prompt: 'Summarize the main points in the selected documents.' },
  { icon: Lightbulb, label: 'Key insights', prompt: 'What are the key insights and why do they matter?' },
  {
    icon: Columns2,
    label: 'Compare documents',
    prompt: 'Compare the selected documents. What do they agree and disagree on?',
  },
]
const blank: Workspace = { documents: [], chats: [], configured: false, model: '' }
const onMobile = () => window.matchMedia('(max-width: 760px)').matches
type Modal = 'settings' | 'help' | 'scope' | null
type Deletion = { id: string; name: string; type: 'chats' | 'documents' }

export default function App() {
  const [workspace, setWorkspace] = useState(blank)
  const { documents, chats, configured, model } = workspace
  const [selected, setSelected] = useState<string[]>([])
  const [chat, setChat] = useState<Chat | null>(null)
  const [draft, setDraft] = useState('')
  const [stream, setStream] = useState<Turn | null>(null)
  const [status, setStatus] = useState('')
  const [activity, setActivity] = useState('')
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState(false)
  const [modal, setModal] = useState<Modal>(null)
  const [preview, setPreview] = useState<Passage | null>(null)
  const [deletion, setDeletion] = useState<Deletion | null>(null)
  const [sidebar, setSidebar] = useState(!onMobile())
  const [dragging, setDragging] = useState(false)
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark')
  const [preferLocal, setPreferLocal] = useState(() => localStorage.getItem('local') === 'true')
  const fileInput = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const initial = useRef(true)
  const follow = useRef(true)
  const local = !configured || preferLocal
  const busy = Boolean(stream || activity)
  const welcome = !chat && !stream

  const refresh = useCallback(async () => {
    try {
      const next = await get<Workspace>('workspace')
      setWorkspace(next)
      setOffline(false)
      const ids = next.documents.map((doc) => doc.id)
      if (initial.current) {
        setSelected(ids.slice(0, 30))
        initial.current = false
      } else {
        setSelected((prev) => prev.filter((id) => ids.includes(id)))
      }
    } catch {
      setOffline(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const resize = () => setSidebar(!onMobile())
    const mq = window.matchMedia('(max-width: 760px)')
    mq.addEventListener('change', resize)
    window.addEventListener('focus', refresh)
    return () => {
      mq.removeEventListener('change', resize)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  function newChat() {
    if (busy) return
    setChat(null)
    setDraft('')
    setNotice('')
    if (onMobile()) setSidebar(false)
    field.current?.focus()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (modal || deletion || preview) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        newChat()
      }
      if (e.key === 'Escape' && onMobile()) setSidebar(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (thread.current && follow.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [stream, chat])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    if (!field.current) return
    field.current.style.height = 'auto'
    field.current.style.height = Math.min(field.current.scrollHeight, 152) + 'px'
  }, [draft, welcome])

  async function openChat(id: string) {
    if (busy) return
    setActivity('Opening conversation')
    try {
      const next = await get<Chat>('chats/' + id)
      follow.current = true
      setChat(next)
      setSelected(next.selected)
      setNotice('')
      setDraft('')
      if (onMobile()) setSidebar(false)
    } catch (error) {
      setNotice((error as Error).message)
    } finally {
      setActivity('')
    }
  }

  function toggle(id: string) {
    if (selected.length >= 30 && !selected.includes(id)) {
      setNotice('Select up to 30 documents at a time.')
      return
    }
    setSelected((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]))
    setNotice('')
  }

  async function addFiles(files: FileList | null) {
    if (busy || !files?.length) return
    setModal(null)
    setNotice('')
    if (onMobile()) setSidebar(false)
    const messages = []
    const ids: string[] = []
    for (const file of Array.from(files)) {
      if (file.size > 25 * 1024 * 1024 || !/\.(pdf|docx|txt)$/i.test(file.name)) {
        messages.push(file.name + ' — choose a PDF, DOCX or TXT file up to 25 MB.')
        continue
      }
      setActivity('Indexing ' + file.name)
      try {
        const doc = await upload(file)
        ids.push(doc.id)
        if (doc.duplicate)
          messages.push(doc.name + ' is already in your library. Selected it for this chat.')
        if (doc.skipped)
          messages.push(doc.name + ' — skipped ' + doc.skipped + ' page(s) with no readable text.')
      } catch (error) {
        messages.push(file.name + ' — ' + (error as Error).message)
      }
    }
    await refresh()
    const merged = Array.from(new Set([...ids, ...selected]))
    if (merged.length > 30) messages.push('Selected the first 30 files, including your newest uploads.')
    setSelected(merged.slice(0, 30))
    setActivity('')
    setNotice(messages.join(' '))
    field.current?.focus()
  }

  async function confirmDelete() {
    if (!deletion) return
    const { id, type } = deletion
    setDeletion(null)
    setActivity('Removing item')
    try {
      await remove(type + '/' + id)
      if (type === 'chats' && chat?.id === id) {
        setChat(null)
        setDraft('')
      } else if (type === 'documents' && chat) {
        setChat(await get<Chat>('chats/' + chat.id))
      }
      await refresh()
      setNotice('')
    } catch (error) {
      setNotice((error as Error).message)
    } finally {
      setActivity('')
    }
  }

  async function submit() {
    if (busy) return
    if (!documents.length) {
      fileInput.current?.click()
      return
    }
    if (!selected.length || selected.length > 30) {
      setModal('scope')
      return
    }
    const question = draft.trim()
    if (!question) {
      field.current?.focus()
      return
    }
    follow.current = true
    setNotice('')
    setDraft('')
    setStatus('Searching your documents')
    setStream({ question, answer: '', mode: local ? 'local' : 'gemini', sources: [] })
    controller.current = new AbortController()
    try {
      const result = await ask(
        { question, chat_id: chat?.id ?? null, selected, local },
        controller.current.signal,
        (event) => {
          if (event.type === 'status') setStatus(event.label)
          else setStream((previous) => previous && { ...previous, answer: previous.answer + event.text })
        },
      )
      setStream(null)
      setChat({
        id: result.chat_id,
        title: chat?.title ?? question.slice(0, 68),
        selected,
        turns: [...(chat?.turns ?? []), result],
      })
      void refresh()
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setNotice((error as Error).message)
      setDraft(question)
    } finally {
      setStream(null)
      controller.current = null
      field.current?.focus()
    }
  }

  function chooseMode(useLocal: boolean) {
    localStorage.setItem('local', String(useLocal))
    setPreferLocal(useLocal)
    setModal(null)
  }
  const scope = !selected.length
    ? 'No documents'
    : selected.length === documents.length
      ? 'All documents'
      : selected.length === 1
        ? documents.find((d) => selected.includes(d.id))?.name
        : selected.length + ' documents'

  const list = documents.map((doc) => (
    <div key={doc.id} className="side-row group">
      <label className="flex gap-2.5 items-center flex-1 min-w-0" title={doc.name}>
        <input
          disabled={busy}
          type="checkbox"
          checked={selected.includes(doc.id)}
          onChange={() => toggle(doc.id)}
        />
        <span className="truncate">{doc.name}</span>
      </label>
      {modal === 'scope' ? (
        <span className="muted uppercase text-xs">{doc.kind}</span>
      ) : (
        <button
          className="row-action"
          aria-label={'Delete ' + doc.name}
          disabled={busy}
          onClick={() => setDeletion({ type: 'documents', id: doc.id, name: doc.name })}
        >
          <Trash2 size={15} />
        </button>
      )}
    </div>
  ))

  return (
    <div
      className="app flex"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (!busy) setDragging(true)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        void addFiles(e.dataTransfer.files)
      }}
    >
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept=".pdf,.docx,.txt"
        onChange={(e) => {
          void addFiles(e.target.files)
          e.target.value = ''
        }}
      />
      {sidebar && (
        <>
          <button className="backdrop" aria-label="Close sidebar" onClick={() => setSidebar(false)} />
          <aside className="flex flex-col">
            <div className="brand flex items-center gap-2.5">
              <img alt="" src="/folio.svg" width="33" />
              Folio
              <button
                className="icon-btn ml-auto"
                aria-label="Collapse sidebar"
                onClick={() => setSidebar(false)}
              >
                <PanelLeft size={19} />
              </button>
            </div>
            <button className="new-chat flex items-center gap-2" disabled={busy} onClick={newChat}>
              <Plus size={19} />
              New chat{' '}
              <kbd className="ml-auto">{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>
            <div className="side-scroll">
              <div className="side-heading flex items-center gap-2">
                Documents
                <span className="count">{documents.length}</span>
                {documents.length > 0 && (
                  <button
                    disabled={busy}
                    className="ml-auto icon-btn"
                    aria-label="Add documents"
                    onClick={() => fileInput.current?.click()}
                  >
                    <Plus size={17} />
                  </button>
                )}
              </div>
              {list}
              <button
                className={
                  'upload flex items-center justify-center gap-2 ' +
                  (documents.length ? 'compact' : 'flex-col')
                }
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <CloudUpload size={documents.length ? 17 : 24} />
                <span>Upload files</span>
                {!documents.length && <small>PDF, DOCX, TXT</small>}
              </button>
              <div className="side-heading recent">Recent chats</div>
              {!chats.length && <p className="empty-history">No conversations yet</p>}
              {chats.map((item) => (
                <div className={'side-row group ' + (chat?.id === item.id ? 'current' : '')} key={item.id}>
                  <button
                    disabled={busy}
                    className="flex items-center flex-1 min-w-0 gap-2.5 text-left"
                    onClick={() => openChat(item.id)}
                  >
                    <MessageSquare size={15} />
                    <span className="truncate">{item.title}</span>
                  </button>
                  <button
                    className="row-action"
                    aria-label={'Delete ' + item.title}
                    disabled={busy}
                    onClick={() => setDeletion({ type: 'chats', id: item.id, name: item.title })}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <div className="side-bottom">
              <button onClick={() => setModal('help')}>
                <CircleHelp size={18} />
                Help & tips
              </button>
              <button
                onClick={() => {
                  void refresh()
                  setModal('settings')
                }}
              >
                <Settings2 size={18} />
                Settings
              </button>
            </div>
          </aside>
        </>
      )}

      <main className="flex flex-col min-w-0 flex-1">
        <header className="flex items-center gap-3">
          <button
            className={'icon-btn ' + (sidebar ? 'hidden' : '')}
            aria-label="Open sidebar"
            onClick={() => setSidebar(true)}
          >
            <PanelLeft size={20} />
          </button>
          <span className="truncate header-title">{chat?.title ?? 'New chat'}</span>
          <button
            className="mode flex items-center gap-2 ml-auto"
            onClick={() => {
              void refresh()
              setModal('settings')
            }}
          >
            {local ? <span className="dot" /> : <Sparkles size={15} />}
            {offline ? 'Disconnected' : local ? 'Local search' : 'Gemini Flash'}
            <ChevronDown size={14} />
          </button>
          <button
            className="icon-btn"
            aria-label={dark ? 'Light mode' : 'Dark mode'}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </header>
        {!welcome && (
          <div
            className="thread"
            role="log"
            aria-label="Conversation"
            ref={thread}
            onScroll={(e) => {
              const el = e.currentTarget
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96
            }}
          >
            <div className="column">
              {chat?.turns.map((turn, i) => (
                <Exchange key={chat.id + i} turn={turn} open={setPreview} />
              ))}
              {stream && <Exchange turn={stream} open={setPreview} status={status} />}
            </div>
          </div>
        )}
        <div className={welcome ? 'welcome' : 'docked'}>
          <div className="column">
            {welcome && (
              <div className="introduction text-center">
                <Landscape dark={dark} />
                <h1>Ask your documents</h1>
                <p>
                  {documents.length
                    ? 'Ask a question to explore your selected sources.'
                    : 'Upload your files and get answers with citations.'}
                </p>
              </div>
            )}
            <div className="composer">
              <textarea
                ref={field}
                placeholder="Ask a question about your documents…"
                aria-label="Ask a question"
                maxLength={4000}
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void submit()
                  }
                }}
              />
              <div className="flex items-center gap-2">
                <button
                  className="attach"
                  disabled={busy}
                  aria-label="Attach files"
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip size={17} /> <span>Attach</span>
                </button>
                <button className="scope" disabled={busy} onClick={() => setModal('scope')}>
                  <Files size={16} />
                  <span className="truncate">{scope}</span>
                  <ChevronDown size={13} />
                </button>
                {stream ? (
                  <button
                    className="send ml-auto"
                    aria-label="Stop answer"
                    onClick={() => controller.current?.abort()}
                  >
                    <Square fill="currentColor" size={14} />
                  </button>
                ) : (
                  <button
                    aria-label="Send question"
                    disabled={!!activity || offline}
                    className="send ml-auto"
                    onClick={submit}
                  >
                    <ArrowUp size={21} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>
            {welcome && (
              <div className="suggestions flex justify-center flex-wrap gap-2.5">
                {suggestions.map(({ icon: Icon, label, prompt }) => (
                  <button
                    key={label}
                    onClick={() => {
                      setDraft(prompt)
                      field.current?.focus()
                    }}
                  >
                    <Icon size={16} />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <footer>
          {local ? (
            <>
              Showing local matches.{' '}
              <button onClick={() => setModal('settings')}>
                {configured ? 'Switch to Gemini' : 'Connect Gemini'}
              </button>{' '}
              for AI answers.
            </>
          ) : (
            'Folio can make mistakes. Check the cited sources.'
          )}
        </footer>
      </main>

      {(activity || notice || offline) && (
        <div className="toast" role="status">
          {activity ? (
            <>
              <LoaderCircle className="animate-spin" size={17} />
              <span className="truncate">{activity}…</span>
            </>
          ) : offline ? (
            <>
              Can’t reach the local server.<button onClick={refresh}>Retry</button>
            </>
          ) : (
            <>
              <span>{notice}</span>
              <button aria-label="Dismiss" onClick={() => setNotice('')}>
                <X size={17} />
              </button>
            </>
          )}
        </div>
      )}
      {dragging && (
        <div className="drop" onDragLeave={() => setDragging(false)}>
          <CloudUpload size={36} />
          Drop files to add them to Folio
        </div>
      )}
      {modal === 'scope' && (
        <Dialog title="Choose documents" close={() => setModal(null)}>
          <p>Select up to 30 files to search together.</p>
          {documents.length > 0 && (
            <div className="scope-list">
              <button
                onClick={() =>
                  setSelected(
                    selected.length === Math.min(30, documents.length)
                      ? []
                      : documents.slice(0, 30).map((d) => d.id),
                  )
                }
              >
                {selected.length === Math.min(30, documents.length)
                  ? 'Clear selection'
                  : documents.length > 30
                    ? 'Select first 30'
                    : 'Select all'}
              </button>
              {list}
            </div>
          )}
          <div className="actions">
            <button className="secondary" onClick={() => fileInput.current?.click()}>
              Upload files
            </button>
            <button
              className="primary"
              disabled={!selected.length || selected.length > 30}
              onClick={() => setModal(null)}
            >
              Done
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'settings' && (
        <Dialog title="Settings" close={() => setModal(null)}>
          <h3>Answer mode</h3>
          <button className="option" onClick={() => chooseMode(true)}>
            <Search size={18} />
            <span>
              Local search<small>Find matching passages on this device.</small>
            </span>
            {local && <Check size={18} />}
          </button>
          <button className="option" disabled={!configured} onClick={() => chooseMode(false)}>
            <Sparkles size={18} />
            <span>
              Gemini Flash<small>{configured ? model : 'API key required'}</small>
            </span>
            {!local && <Check size={18} />}
          </button>
          <p>
            Gemini receives your question, relevant passages and recent conversation for follow-ups. Files
            and search indexes stay on this device.
          </p>
          {!configured && (
            <div className="setup">
              Add <code>GEMINI_API_KEY</code> to <code>backend/.env</code> and save the file.
              <button className="block mt-3" onClick={refresh}>
                Check connection settings
              </button>
            </div>
          )}
        </Dialog>
      )}
      {modal === 'help' && (
        <Dialog title="Help & tips" close={() => setModal(null)}>
          <h3>1. Add your files</h3>
          <p>
            Drop PDF, DOCX or UTF-8 TXT files anywhere. Each file can be up to 25 MB. Image-only scans need
            OCR first.
          </p>
          <h3>2. Choose what to search</h3>
          <p>
            Check files in Documents to include them. Keep the same selection for follow-up questions. Local
            search finds excerpts. Gemini writes answers from those excerpts.
          </p>
          <h3>3. Check a citation</h3>
          <p>
            Open a source to read the original passage or view its PDF page. Use Shift + Enter to add a line
            and Enter to send.
          </p>
        </Dialog>
      )}
      {deletion && (
        <Dialog
          title={deletion.type === 'chats' ? 'Delete chat?' : 'Delete document?'}
          close={() => setDeletion(null)}
        >
          <p className="break-words">
            Remove <strong>{deletion.name}</strong> from this device?{' '}
            {deletion.type === 'documents'
              ? 'Past answers will remain, but you won’t be able to open its citations.'
              : 'This removes the conversation and keeps your documents.'}
          </p>
          <div className="actions">
            <button className="secondary" onClick={() => setDeletion(null)}>
              Cancel
            </button>
            <button className="primary danger" onClick={confirmDelete}>
              Delete
            </button>
          </div>
        </Dialog>
      )}
      {preview && (
        <Preview
          source={preview}
          doc={documents.find((d) => d.id === preview.doc)}
          close={() => setPreview(null)}
        />
      )}
    </div>
  )
}
