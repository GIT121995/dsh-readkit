type ScanJob = {
  id: string, name: string, total: number, done: number, stage?: string,
  state: 'running' | 'failed' | 'interrupted' | 'ready', error?: string
}

// Completed receipts from before progress tracking can omit the page count.
function scanJob(value: unknown): ScanJob | null {
  if (!panelRecord(value)) return null
  const { id, name, total, state, stage, error } = value
  const done = value.done ?? (state === 'ready' ? total : undefined)
  if (typeof id !== 'string' || !id || typeof name !== 'string'
    || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0
    || typeof done !== 'number' || !Number.isSafeInteger(done) || done < 0 || done > total
    || (state !== 'running' && state !== 'failed' && state !== 'interrupted' && state !== 'ready')) return null
  return { id, name, total, done, state, stage: typeof stage === 'string' ? stage : undefined,
    error: typeof error === 'string' ? error : undefined }
}

// The host owns work. A remounted panel discovers it without reposting the PDF.
function useScans(refresh: React.Dispatch<React.SetStateAction<number>>) {
  const [jobs, setJobs] = React.useState<ScanJob[]>([])
  const [selected, select] = React.useState('')
  const [revision, update] = React.useState(0)
  const [offline, setOffline] = React.useState(false)
  const [acting, setActing] = React.useState(false)
  const known = React.useRef(new Set<string>())
  const adopt = (rows: ScanJob[]) => {
    if (rows.some(j => j.state === 'ready' && !known.current.has(j.id))) refresh(n => n+1)
    known.current = new Set(rows.filter(j => j.state === 'ready').map(j => j.id))
    setJobs(rows)
    setOffline(false)
  }
  React.useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      let wait = 0
      try {
        const response = await fetch('/readkit/api/scans', { signal: controller.signal })
        if (!response.ok) throw Error()
        const value: unknown = await response.json()
        if (!panelRecord(value) || !Array.isArray(value.jobs)) throw Error()
        const rows = value.jobs.flatMap((item: unknown) => scanJob(item) ?? [])
        if (controller.signal.aborted) return
        adopt(rows)
        if (rows.some(j => j.state === 'running')) wait = rows.some(j => !j.total) ? 350 : 1200
      } catch {
        if (controller.signal.aborted) return
        setOffline(true)
        wait = 4000
      }
      if (wait) timer = setTimeout(poll, wait)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [revision])
  function accept(job: ScanJob) {
    setJobs(rows => [job, ...rows.filter(j => j.id !== job.id)])
    select(job.id)
    update(n => n+1)
  }
  async function action(job: ScanJob, command: 'retry' | 'clear') {
    setActing(true)
    try {
      const response = await fetch('/readkit/api/import?scan=' + encodeURIComponent(job.id) + '&action=' + command,
        { method: 'POST', headers: { 'content-type': 'application/json' } })
      if (!response.ok) throw Error()
      if (command === 'clear') select('')
      update(n => n+1)
    } catch { setOffline(true) } finally { setActing(false) }
  }
  return { jobs, current: jobs.find(j => j.id === selected), select, accept, action, offline, acting }
}

type ScanProps = { t: Translate, scans: ReturnType<typeof useScans>, job: ScanJob }
function ScanProgress({ t, scans, job }: ScanProps) {
  const failed = job.state === 'failed' || job.state === 'interrupted'
  const label = job.state !== 'running' ? job.state : !job.total ? 'prepare'
    : job.stage === 'queued' ? 'queued' : job.stage === 'extract' ? 'extract' : job.done === job.total ? 'publish' : 'ocr'
  return h('div', { className: 'rk-scan-info', 'data-readkit-scan-state': job.state },
    h('div', { className: 'rk-scan-line' },
      h('span', { role: 'status' }, t(`scan.${label}`), job.total ? ' · ' + job.done + ' / ' + job.total : ''),
      failed && h('button', { className: 'rk-btn rk-btn-accent', type: 'button', disabled: scans.acting,
        onClick: () => scans.action(job, 'retry'), 'data-readkit-scan-retry': '' }, t('scan.retry')),
      job.state !== 'running' && h('button', { className: 'rk-btn', type: 'button', disabled: scans.acting,
        onClick: () => { if (!failed || window.confirm(t('scan.confirm'))) scans.action(job, 'clear') },
        'data-readkit-scan-clear': '' }, t(failed ? 'scan.discard' : 'scan.close'))),
    job.state === 'running' && h('span', { className: 'rk-book-progress' },
      h('span', { className: 'rk-progress-fill', style: { width: (job.total ? job.done/job.total*100 : 0) + '%' } })),
    failed && job.error && h('div', { className: 'rk-error', role: 'alert' }, job.error),
    scans.offline && h('div', { role: 'alert' }, t('scan.offline')))
}

function ScanReader({ t, scans, job }: ScanProps) {
  const [page, go] = React.useState(1)
  const [zoom, enlarge] = React.useState(false)
  const [showText, toggle] = React.useState(false)
  const [text, setText] = React.useState<string | null>(null)
  const [loaded, setLoaded] = React.useState('')
  const [failed, fail] = React.useState('')
  const [version, reload] = React.useState(0)
  const url = '/readkit/api/scan?id=' + encodeURIComponent(job.id) + '&page=' + page + '&v=' + version
  const available = page <= job.done
  React.useEffect(() => {
    setText(null)
    if (!available) return
    return readerRequest(url + '&text=1', value =>
      setText(panelRecord(value) && typeof value.text === 'string' ? value.text : null))
  }, [url, available, job.stage])
  function turn(n: number) {
    if (Number.isInteger(n) && n >= 1 && n <= job.total) {
      setText(null)
      toggle(false)
      go(n)
    }
  }
  return h('div', { className: 'rk-view', 'data-readkit-scan-reader': '' },
    h('div', { className: 'rk-bar' },
      h('button', { className: 'rk-btn', type: 'button', onClick: () => scans.select(''), 'data-readkit-back': '' }, '‹ ', t('scan.shelf')),
      h('span', { className: 'rk-bar-title', title: job.name }, job.name)),
    h(ScanProgress, { t, scans, job }),
    h('div', { className: 'rk-bar rk-bar-wrap' },
      h('button', { className: 'rk-btn rk-btn-outline', type: 'button', 'aria-pressed': !showText, onClick: () => toggle(false) }, t('scan.original')),
      h('button', { className: 'rk-btn rk-btn-outline', type: 'button', 'aria-pressed': showText, disabled: text == null,
        'data-readkit-scan-text': '', onClick: () => toggle(true) }, t('scan.text')),
      !showText && h('button', { className: 'rk-btn', type: 'button', onClick: () => enlarge(!zoom) }, zoom ? t('scan.fit') : '200%')),
    h('div', { key: page, className: 'rk-scroll rk-scan-page' },
      showText && text != null ? h('div', { className: 'rk-prose rk-ui-page', style: { whiteSpace: 'pre-wrap' } }, text || t('scan.blank'))
      : !job.total ? h('div', { className: 'rk-note' }, t(job.state === 'running' ? 'scan.prepare' : 'scan.unavailable'))
      : failed === url ? h('button', { className: 'rk-btn', type: 'button', onClick: () => reload(n => n+1) }, t('scan.reload'))
      : h(React.Fragment, null,
        loaded !== url && h('div', { className: 'rk-note' }, t('scan.loading')),
        h('img', { key: url, src: url, alt: job.name + ' · ' + page, 'data-readkit-scan-page': page,
          style: { width: zoom ? '200%' : '100%', maxWidth: 'none', display: 'block' },
          onLoad: () => setLoaded(url), onError: () => fail(url) }))),
    h('div', { className: 'rk-bar rk-scan-nav' },
      h('button', { type: 'button', className: 'rk-btn', disabled: page <= 1, onClick: () => turn(page-1) }, t('scan.prev')),
      h('span', null, h('input', { key: page, type: 'number', min: 1, max: job.total || 1,
        defaultValue: page, 'aria-label': t('scan.page'), onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }, onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
          const n = e.currentTarget.valueAsNumber
          e.currentTarget.value = String(page)
          if (n !== page) turn(n)
        } }), ' / ', job.total || '…'),
      h('button', { type: 'button', className: 'rk-btn', 'data-readkit-scan-next': '', disabled: page >= job.total,
        onClick: () => turn(page+1) }, t('scan.next'))))
}

const ACCEPT = '.epub,.pdf,.docx,.txt,.md,.markdown,.html,.htm,.xhtml,.mobi,.azw3,.fb2'
const SUPPORTED_EXT = new Set(ACCEPT.split(','))
const MAX_IMPORT_BYTES = 50 * 1024 * 1024
const ERROR_KEYS: Record<string, LabelKey> = {
  UNSUPPORTED_FORMAT: 'import.unsupported',
  TOO_LARGE: 'import.tooLarge',
  EMPTY_FILE: 'import.errorEmpty',
  INGEST_FAILED: 'import.errorIngest',
  IMPORT_FAILED: 'import.errorGeneric',
  NO_TEXT: 'import.errorNoText',
}

type ImportBook = { id?: string, name: string, title?: string, chapters?: number, warnings?: string[] }
const importErrorText = (t: Translate, status: number, data: unknown) => {
  if (status === 401 || status === 403) return t('import.errorUnauthorized')
  const key = panelRecord(data) && typeof data.code === 'string' ? ERROR_KEYS[data.code] : undefined
  return key ? t(key) : t('import.errorGeneric')
}

function useBookImport(t: Translate) {
  const [reloads, setReloads] = React.useState(0)
  const scans = useScans(setReloads)
  const [importing, setImporting] = React.useState('')
  const [importError, setImportError] = React.useState('')
  const [added, setAdded] = React.useState<ImportBook | null>(null)

  async function addBook(file: File) {
    setImportError('')
    setAdded(null)
    const dot = String(file.name).lastIndexOf('.')
    const ext = dot >= 0 ? String(file.name).slice(dot).toLowerCase() : ''
    if (!SUPPORTED_EXT.has(ext)) {
      setImportError(t('import.unsupported'))
      return
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError(t('import.tooLarge'))
      return
    }
    setImporting(file.name)
    try {
      let response
      try {
        response = await fetch(`/readkit/api/import?name=${encodeURIComponent(file.name)}${ext === '.pdf' ? '&async=1' : ''}`, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        })
      } catch {
        throw new Error(t('import.errorNetwork'))
      }
      const data: unknown = await response.json().catch(() => null)
      if (!response.ok || !panelRecord(data) || data.ok !== true) {
        throw new Error(importErrorText(t, response.status, data))
      }
      if (data.job) {
        const job = scanJob(data.job)
        if (!job) throw new Error(t('import.errorGeneric'))
        return scans.accept(job)
      }
      const book = panelRecord(data.book) ? data.book : {}
      setAdded({ name: file.name, id: typeof book.id === 'string' ? book.id : undefined,
        title: typeof book.title === 'string' ? book.title : undefined,
        chapters: typeof book.chapters === 'number' ? book.chapters : undefined,
        warnings: textBlocks(book.warnings) ? book.warnings : undefined })
      setReloads(value => value + 1)
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error))
    } finally {
      setImporting('')
    }
  }

  return { importing, importError, added, setAdded, reloads, addBook, scans }
}
