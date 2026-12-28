type StudioParams = { bookId: string, no: number, force?: boolean, mode?: string, style?: string }
type PanelJob = ReaderJob & { params: StudioParams }
type PanelJobs = Record<StudioKind, PanelJob | null>

function useStudioJobs(t: Translate, current: PanelFrame,
  showCompletedEdition: ReturnType<typeof useNavigation>['showCompletedEdition']) {
  const [chapterRefresh, setChapterRefresh] = useState(0)
  const [jobs, setJobs] = useState<PanelJobs>({ translate: null, illustrate: null })
  const timers = useRef<Record<StudioKind, number | null>>({ translate: null, illustrate: null })
  const tokens = useRef({ translate: 0, illustrate: 0 })
  const aliveRef = useRef(true)

  function stopPolling(type: StudioKind) {
    const timer = timers.current[type]
    if (timer !== null) clearTimeout(timer)
    timers.current[type] = null
  }

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      for (const kind of ['translate', 'illustrate'] as const) {
        stopPolling(kind)
        tokens.current[kind]++
      }
    }
  }, [])

  function active(type: StudioKind, token: number) {
    return aliveRef.current && tokens.current[type] === token
  }

  function update(type: StudioKind, patch: Partial<JobInfo>) {
    setJobs(previous => {
      const job = previous[type]
      return job ? { ...previous, [type]: { ...job, ...patch } } : previous
    })
  }

  async function reply(response: Response, fallback: LabelKey) {
    const data: unknown = await response.json().catch(() => null)
    if (response.ok && panelRecord(data) && data.ok) return data
    const message = panelRecord(data) && typeof data.error === 'string' ? data.error.trim() : ''
    throw new Error(message || t(fallback))
  }

  async function startStudioJob(type: StudioKind, params: StudioParams) {
    const { bookId, no, ...options } = params
    const token = ++tokens.current[type]
    stopPolling(type)
    const base: PanelJob = { key: `${bookId}:${no}`, status: 'starting', stage: 'queued', params }
    setJobs(previous => ({ ...previous, [type]: base }))
    try {
      const data = await reply(await fetch(`${STUDIO_BASE}?action=${type}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: bookId, no, ...options }),
      }), 'job.startFailed')
      if (!active(type, token)) return
      if (typeof data.jobId !== 'string' || !data.jobId) throw new Error(t('job.startFailed'))
      update(type, { jobId: data.jobId, status: 'running' })
      schedulePoll(type, data.jobId, token, params)
    } catch (error) {
      if (active(type, token)) update(type, {
        status: 'error', stage: 'error', error: readableError(t, error, 'job.startFailed'),
      })
    }
  }

  function schedulePoll(type: StudioKind, jobId: string, token: number, params: StudioParams) {
    stopPolling(type)
    timers.current[type] = setTimeout(async () => {
      timers.current[type] = null
      if (!active(type, token)) return
      try {
        const data = await reply(await fetch(`${STUDIO_BASE}?action=job&id=${encodeURIComponent(jobId)}`,
          { cache: 'no-store' }), 'job.notFound')
        if (!active(type, token)) return
        const job = data.job
        if (!panelRecord(job)) throw new Error(t('job.notFound'))
        const status = job.status ?? 'running'
        if (status !== 'running' && status !== 'starting' && status !== 'pending' && status !== 'queued'
          && status !== 'done' && status !== 'error' && status !== 'cancelled') throw new Error(t('job.pollFailed'))
        const message = typeof job.error === 'string' ? job.error.trim() : ''
        update(type, {
          status, stage: typeof job.stage === 'string' ? job.stage : '',
          done: Number.isFinite(Number(job.done)) ? Number(job.done) : 0,
          total: Number.isFinite(Number(job.total)) ? Number(job.total) : 0,
          error: status === 'error' ? message || t('job.failed') : message || null,
        })
        if (status === 'done') {
          if (type === 'translate') setChapterRefresh(value => value + 1)
          else if (panelRecord(job.result)) await handleIllustrationReady(params, job.result, token)
        } else if (status !== 'error' && status !== 'cancelled') {
          schedulePoll(type, jobId, token, params)
        }
      } catch (error) {
        if (active(type, token)) update(type, {
          status: 'error', stage: 'error', error: readableError(t, error, 'job.pollFailed'),
        })
      }
    }, 500)
  }

  async function handleIllustrationReady({ bookId, no }: StudioParams, result: Record<string, unknown>, token: number) {
    let edition: PanelEdition | undefined
    try {
      const response = await fetch(`/readkit/api/illustrated?id=${encodeURIComponent(bookId)}`)
      edition = editionsOf(await response.json()).find((item): item is PanelEdition =>
        (item.status === undefined || item.status === 'ready') && typeof item.url === 'string'
        && String(item.edition) === String(result.edition))
    } catch { /* Fall back to the published edition URL. */ }
    if (!active('illustrate', token)) return
    if (!edition && typeof result.edition === 'string' && result.edition) {
      edition = {
        id: bookId, chapterNo: no, edition: result.edition, title: result.title || '', status: 'ready',
        url: `/readkit/editions?id=${encodeURIComponent(bookId)}&edition=${encodeURIComponent(result.edition)}`,
      }
    }
    if (!edition) return
    setChapterRefresh(value => value + 1)
    showCompletedEdition(bookId, no, edition)
  }

  async function cancelJob(type: StudioKind) {
    const record = jobs[type]
    if (!record?.jobId || (record.status !== 'running' && record.status !== 'starting')) return
    const token = tokens.current[type]
    try {
      await reply(await fetch(`${STUDIO_BASE}?action=cancel`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: record.jobId, jobId: record.jobId }),
      }), 'job.cancelFailed')
    } catch (error) {
      if (active(type, token)) update(type, { error: readableError(t, error, 'job.cancelFailed') })
    }
  }

  function dismissJob(type: StudioKind) {
    tokens.current[type]++
    stopPolling(type)
    setJobs(previous => ({ ...previous, [type]: null }))
  }

  function retryJob(type: StudioKind) {
    const record = jobs[type]
    if (record) startStudioJob(type, record.params)
  }

  function startTranslate(force: boolean) {
    if (!current || current.view !== 'reader') return
    startStudioJob('translate', {
      bookId: current.bookId,
      no: current.no,
      force: Boolean(force),
    })
  }

  function startIllustrate() {
    if (!current || current.view !== 'reader') return
    startStudioJob('illustrate', {
      bookId: current.bookId,
      no: current.no,
      mode: 'story',
      style: 'deco-silhouette',
    })
  }

  return { aliveRef, jobs, chapterRefresh, startTranslate, startIllustrate, cancelJob, dismissJob, retryJob }
}
