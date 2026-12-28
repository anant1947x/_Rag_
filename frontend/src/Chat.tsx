import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  LoaderCircle,
  X,
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { DocumentInfo, Passage, Turn } from './api'

export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal">
        <div className="modal-header flex items-center justify-between gap-4">
          <h2 className="truncate">{title}</h2>
          <button onClick={close} className="icon-btn" aria-label="Close">
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function locationLabel(source: Passage) {
  return (source.kind === 'pdf' ? 'Page ' : 'Section ') + source.page
}

export function Preview({
  source,
  doc,
  close,
}: {
  source: Passage
  doc?: DocumentInfo
  close: () => void
}) {
  const [page, setPage] = useState(source.page)
  const [failed, setFailed] = useState(false)
  const pdf = source.kind === 'pdf'
  return (
    <Dialog title={source.name} close={close} wide={pdf}>
      <div className="preview-content">
        <h3>{locationLabel(source)} · Cited passage</h3>
        <blockquote>{source.text}</blockquote>
        {pdf && doc && (
          <>
            <div className="page-controls flex items-center justify-center gap-3">
              <button
                className="icon-btn"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </button>
              <span>
                Page {page} of {doc.pages}
              </span>
              <button
                className="icon-btn"
                aria-label="Next page"
                disabled={page >= doc.pages}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            {failed ? (
              <p>Couldn’t display this page.</p>
            ) : (
              <img
                key={page}
                alt={'Page ' + page}
                src={'/api/documents/' + source.doc + '/pages/' + page}
                onError={() => setFailed(true)}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}

export function Exchange({
  turn,
  open,
  status,
}: {
  turn: Turn
  open: (s: Passage) => void
  status?: string
}) {
  const [copied, setCopied] = useState(false)
  const { sources, question, answer, mode } = turn
  const local = mode === 'local'
  const cited = sources.filter((s) => answer.includes('[' + s.number + ']'))
  const markdown = answer.replace(/\[(\d+)\](?!\()/g, '[$1](#source-$1)')
  async function copyAnswer() {
    const text =
      local && sources.length
        ? sources.map((s) => s.text + ' — ' + s.name + ', ' + locationLabel(s)).join('\n\n')
        : answer
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  return (
    <article className="exchange">
      <div className="question">{question}</div>
      <div className="flex items-center gap-2 font-semibold mb-3">
        <img alt="" src="/folio.svg" width="23" /> Folio
        {local && <span className="local-label">Local search</span>}
      </div>
      {status && !answer && (
        <div className="muted flex items-center gap-2">
          <LoaderCircle className="animate-spin" size={16} />
          {status}…
        </div>
      )}
      {local ? (
        <p className="muted">{answer}</p>
      ) : (
        <div className="markdown">
          <Markdown
            remarkPlugins={[remarkGfm]}
            skipHtml
            components={{
              img: () => null,
              a: ({ href, children }) => {
                const match = href?.match(/^#source-(\d+)$/)
                const source = match && sources.find((s) => s.number === Number(match[1]))
                if (!match) return <>{children}</>
                if (!source)
                  return status ? null : <span className="muted text-xs"> [source unavailable]</span>
                return (
                  <button
                    className="cite"
                    title={source.name + ' · ' + locationLabel(source)}
                    onClick={() => open(source)}
                  >
                    {source.number}
                  </button>
                )
              },
            }}
          >
            {markdown}
          </Markdown>
        </div>
      )}
      {local && !status && !sources.length && answer.startsWith('Showing') && (
        <p className="muted">The matching documents were deleted.</p>
      )}
      <div className={local ? 'space-y-3 mt-4' : 'flex flex-wrap gap-2 mt-4'}>
        {(local ? sources : cited).map((s) => (
          <button key={s.number} className={local ? 'result' : 'reference'} onClick={() => open(s)}>
            <span className="flex items-center gap-2 min-w-0">
              {local ? <FileText size={16} /> : <span className="cite">{s.number}</span>}
              <span className="truncate">{s.name}</span>
              <span className="shrink-0 muted">{locationLabel(s)}</span>
              {local && <ArrowUpRight size={16} className="ml-auto" />}
            </span>
            {local && <span className="excerpt line-clamp-3">{s.text}</span>}
          </button>
        ))}
      </div>
      {!status && (
        <button className="copy mt-3" onClick={copyAnswer}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </article>
  )
}
