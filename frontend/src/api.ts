export type DocumentInfo = {
  id: string
  name: string
  kind: 'pdf' | 'txt' | 'docx'
  size: number
  pages: number
  skipped: number
}

export type Passage = Pick<DocumentInfo, 'name' | 'kind'> & {
  id: number
  page: number
  doc: string
  text: string
  number: number
}

export type Summary = { id: string; title: string }
export type Workspace = { documents: DocumentInfo[]; chats: Summary[]; configured: boolean; model: string }
export type Turn = { question: string; answer: string; mode: 'gemini' | 'local'; sources: Passage[] }
export type Chat = Summary & { selected: string[]; turns: Turn[] }

async function request(path: string, options?: RequestInit) {
  const response = await fetch('/api/' + path, options)
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(
      typeof data.detail === 'string' ? data.detail : 'Could not complete the request. Try again.',
    )
  }
  return response
}

export async function get<T>(path: string): Promise<T> {
  return (await request(path)).json()
}

export async function remove(path: string) {
  await request(path, { method: 'DELETE' })
}

export async function upload(file: File): Promise<DocumentInfo & { duplicate: boolean }> {
  const form = new FormData()
  form.set('file', file)
  return (await request('documents', { method: 'POST', body: form })).json()
}

export async function ask(
  payload: { question: string; selected: string[]; chat_id: string | null; local: boolean },
  signal: AbortSignal,
  progress: (data: { type: 'status'; label: string } | { type: 'token'; text: string }) => void,
): Promise<Turn & { chat_id: string }> {
  const res = await request('ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    pending += value
    const rows = pending.split('\n')
    pending = rows.pop()!
    for (const line of rows) {
      if (!line) continue
      const event = JSON.parse(line)
      if (event.type === 'error') throw new Error(event.message)
      if (event.type === 'done') return { ...event, question: payload.question }
      progress(event)
    }
  }
  throw new Error('The response stopped early. Try sending the question again.')
}
