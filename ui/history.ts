interface ReadingSnapshot {
  completed: number[]
  positions: Record<number, SavedPosition>
  last: number | null
  updated: number
  title: string
  mode: ReadingMode
  level: StudyLevel
  ratio: number
  pending?: number
}
interface ShelfBook {
  id: string
  readingKey?: string | null
  chapters: number
  reading?: Record<string, unknown> | null
}

// Early browser caches stored just the scroll ratio.
type SavedPosition = Partial<ReadingPosition> & { ratio: number }

function savedPosition(value: unknown): value is SavedPosition {
  return panelRecord(value) && typeof value.ratio === 'number' && value.ratio >= 0 && value.ratio <= 1
    && (value.mode === undefined || typeof value.mode === 'string')
    && ['block', 'fraction', 'gap'].every(k => value[k] === undefined || typeof value[k] === 'number')
}

// Keep reading state separate from inferred note completion. No book text,
// generated content or model responses belong in browser storage.
type ReadingWarning = '' | 'reading.conflict' | 'reading.saveFailed'
class ReadingHistories extends Map<string, PanelHistory> {
  // Shared only by this panel. A clock correction between two books must
  // not put the earlier one back on top of the shelf.
  lastWrite = 0
}

function readingHistory(book: ShelfBook, onWarning: (key: ReadingWarning) => void, histories: { lastWrite: number }) {
  const key = 'readkit.reading.v1.' + (book.readingKey || encodeURIComponent(book.id))
  function readCache() {
    const value = readStorage(key)
    if (!value) return
    try {
      const raw: unknown = JSON.parse(value)
      if (panelRecord(raw)) return raw
    } catch { /* ignore damaged cache */ }
  }
  let saved: ShelfBook['reading'] = readCache()
  const durable = Boolean(book.readingKey && book.reading !== undefined)
  let base = typeof book.reading?.updated === 'number' ? book.reading.updated : 0
  // An unsent cache is relevant only to the same on-disk revision.
  if (durable && (base || saved?.pending !== undefined) && saved?.pending !== base) saved = book.reading
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= book.chapters
  const completed = new Set(Array.isArray(saved?.completed) ? saved.completed.filter(valid) : [])
  const positions: ReadingSnapshot['positions'] = Object.create(null)
  for (const [n, pos] of Object.entries(panelRecord(saved?.positions) ? saved.positions : {})) {
    if (valid(Number(n)) && savedPosition(pos)) {
      positions[Number(n)] = pos
    }
  }
  const state = {
    completed, positions,
    last: valid(saved?.last) ? saved.last : null,
    updated: typeof saved?.updated === 'number' && Number.isFinite(saved.updated) ? saved.updated : 0,
    title: typeof saved?.title === 'string' ? saved.title : '',
    mode: typeof saved?.mode === 'string' && isReadingMode(saved.mode) ? saved.mode : 'original',
    level: isStudyLevel(saved?.level) ? saved.level : 'B1',
    ratio: typeof saved?.ratio === 'number' && Number.isInteger(saved.ratio) && saved.ratio >= 5 && saved.ratio <= 30 ? saved.ratio : 12,
  }
  // Reloading the panel must preserve ordering across books after a clock rollback.
  if (state.last && Number.isSafeInteger(state.updated) && state.updated < Number.MAX_SAFE_INTEGER) {
    histories.lastWrite = Math.max(histories.lastWrite, state.updated)
  }
  let timer: number | undefined, pending: ReadingSnapshot | null = null
  let checkpoint: number | undefined
  let running = false, forgotten = false, conflict = false
  let previous = ''
  function cache(snapshot: ReadingSnapshot) {
    // A stale tab can reach this point before the host returns its 409.
    // Keep the other tab's unsent position if it has a newer disk revision.
    if (durable) {
      const revision = readCache()?.pending
      if (typeof revision === 'number' && Number.isSafeInteger(revision) && revision > base) return
    }
    writeStorage(key, JSON.stringify(durable ? { ...snapshot, pending: base } : snapshot))
  }
  async function persist() {
    if (running || forgotten || conflict || !pending) return
    running = true
    const snapshot = pending
    pending = null
    try {
      const body = JSON.stringify({ id: book.id, readingKey: book.readingKey, base, state: snapshot })
      const response = await fetch('/readkit/api/reading', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
        keepalive: body.length < 60000,
      })
      if (forgotten) return
      if (response.status === 409) {
        conflict = true
        onWarning('reading.conflict')
        return
      }
      const result: unknown = await response.json()
      if (!response.ok || !panelRecord(result) || !result.ok || result.updated !== snapshot.updated) throw new Error('save')
      base = result.updated
      if (pending) cache(pending)
      onWarning('')
    } catch {
      if (!forgotten) {
        previous = ''
        onWarning('reading.saveFailed')
      }
    } finally {
      running = false
      if (pending) void persist()
    }
  }
  function flush() {
    clearTimeout(timer)
    clearTimeout(checkpoint)
    checkpoint = undefined
    if (forgotten || conflict || !state.last) return
    const snapshot: ReadingSnapshot = { ...state, completed: [...completed] }
    if (JSON.stringify(snapshot) === previous) return
    state.updated = Math.max(Date.now(), histories.lastWrite + 1, state.updated + 1, base + 1)
    if (Number.isSafeInteger(state.updated)) histories.lastWrite = state.updated
    snapshot.updated = state.updated
    // record() replaces whole entries. Copy the index so an in-flight save
    // cannot acquire later chapters while it waits for its base revision.
    snapshot.positions = { ...positions }
    previous = JSON.stringify(snapshot)
    cache(snapshot)
    if (durable) {
      pending = snapshot
      void persist()
    }
  }
  function record(no: number, title: string, position?: ReadingPosition) {
    if (!valid(no)) return
    state.last = no
    state.title = title
    // A second change can occur before the previous DSH write completes.
    state.updated = Math.max(state.updated, Date.now())
    if (position) positions[no] = position
    clearTimeout(timer)
    timer = setTimeout(flush, 250)
    // Continuous scrolling can indefinitely postpone the idle save.
    checkpoint ??= setTimeout(flush, 1500)
  }
  function forget() {
    forgotten = true
    clearTimeout(timer)
    clearTimeout(checkpoint)
    try { window.localStorage.removeItem(key) } catch { /* storage disabled */ }
  }
  return { state, record, flush, forget, retellDrafts: undefined as Map<string, string> | undefined,
    lastChapter: null as ChapterPayload | null, sessions: new Map<number, ChapterSession>() }
}
