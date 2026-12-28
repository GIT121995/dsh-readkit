type StudyResult = {
  blocks: string[], stats?: unknown, title?: unknown, mode?: unknown, direction?: unknown
}
type ChapterSession = Partial<Record<'annotate' | 'mixed:en-zh' | 'mixed:zh-en', StudyResult>>

function validStudyResult(value: unknown): value is StudyResult {
  return panelRecord(value) && textBlocks(value.blocks)
}

// Only cache chapters that have results. Reading another chapter must neither
// allocate an empty session nor write the previous chapter's results into it.
function useChapterStudy(t: Translate, id: string, no: number, history: PanelHistory,
  effectiveMode: ReadingMode, chapterReady: boolean, capturePosition: () => void,
  aliveRef: React.RefObject<boolean>, noRef: React.RefObject<number>) {
  const [studyLevel, setStudyLevel] = useState(history.state.level)
  const [studyRatio, setStudyRatio] = useState(String(history.state.ratio))
  const studyResults = history.sessions.get(no)
  const [, refreshStudy] = useState(0)
  const [studyConfigState, setStudyConfigState] = useState<'idle' | 'loading' | 'ready' | 'unavailable' | 'error'>('idle')
  const [studyConfigError, setStudyConfigError] = useState('')
  const [studyGenerating, setStudyGenerating] = useState(false)
  const [studyError, setStudyError] = useState('')
  const configToken = useRef(0)
  const studyController = useRef<AbortController | null>(null)
  const studyToken = useRef(0)
  const studyModeName = effectiveMode === 'annotate'
    ? 'annotate'
    : (effectiveMode === 'mixed-zh-en' || effectiveMode === 'mixed-en-zh') ? 'mixed' : null
  const studyDirection = effectiveMode === 'mixed-en-zh' ? 'en-zh' : 'zh-en'
  const studyKey: keyof ChapterSession | '' = studyModeName === 'annotate'
    ? 'annotate'
    : studyModeName === 'mixed' ? `mixed:${studyDirection}` : ''
  const activeStudyResult = studyKey ? (studyResults?.[studyKey] || null) : null
  const isStudy = Boolean(studyModeName)
  const canGenerateStudy = chapterReady && isStudy && studyConfigState === 'ready' && !studyGenerating

  function current(token: number, ref: React.RefObject<number>) {
    return aliveRef.current && noRef.current === no && ref.current === token
  }

  function invalidateStudy() {
    configToken.current++
    studyToken.current++
    studyController.current?.abort()
    studyController.current = null
  }

  function resetStudy() {
    invalidateStudy()
    setStudyConfigState('idle')
    setStudyConfigError('')
    setStudyGenerating(false)
    setStudyError('')
  }

  async function fetchStudyConfig() {
    const token = ++configToken.current
    setStudyConfigState('loading')
    setStudyConfigError('')
    try {
      const response = await fetch(learningUrl('config'))
      const value: unknown = await response.json().catch(() => null)
      if (!current(token, configToken)) return
      if (!response.ok) throw new Error(learningErrorText(t, value, 'study.configError'))
      const ready = panelRecord(value) && panelRecord(value.llm) && value.llm.available === true
      setStudyConfigState(ready ? 'ready' : 'unavailable')
    } catch (error) {
      if (!current(token, configToken)) return
      setStudyConfigState('error')
      setStudyConfigError(readableError(t, error, 'study.configError'))
    }
  }

  async function generateStudy() {
    if (!canGenerateStudy || !studyModeName || !studyKey) return
    const parsed = Math.round(Number(studyRatio))
    const payload = {
      id, no, mode: studyModeName, level: studyLevel,
      ratio: studyModeName !== 'mixed' ? null : Number.isFinite(parsed) ? Math.min(30, Math.max(5, parsed)) : 12,
      ...(studyModeName === 'mixed' ? { direction: studyDirection } : {}),
    }
    studyController.current?.abort()
    const controller = new AbortController()
    studyController.current = controller
    const token = ++studyToken.current
    capturePosition()
    setStudyGenerating(true)
    setStudyError('')
    try {
      const response = await fetch(learningUrl('generate'), {
        signal: controller.signal,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const value: unknown = await response.json().catch(() => null)
      if (!current(token, studyToken)) return
      if (!response.ok) throw new Error(learningErrorText(t, value, 'study.generateFailed'))
      if (!panelRecord(value) || !validStudyResult(value.result)) throw new Error(t('study.invalidResult'))
      history.sessions.set(no, { ...history.sessions.get(no), [studyKey]: value.result })
      refreshStudy(revision => revision + 1)
    } catch (error) {
      if (!current(token, studyToken)) return
      setStudyError(readableError(t, error, 'study.generateFailed'))
    } finally {
      if (current(token, studyToken)) {
        studyController.current = null
        setStudyGenerating(false)
      }
    }
  }

  useEffect(() => {
    if (history.state.level === studyLevel && history.state.ratio === Number(studyRatio)) return
    history.state.level = studyLevel
    history.state.ratio = Number(studyRatio)
    history.flush()
  }, [history, studyLevel, studyRatio])

  // 进入学习模式时读取模型服务配置（不调用模型），离开后复位。
  useEffect(() => {
    if (!isStudy) {
      configToken.current += 1
      setStudyConfigState('idle')
      setStudyConfigError('')
      return
    }
    if (!chapterReady || studyConfigState !== 'idle') return
    fetchStudyConfig()
  }, [isStudy, chapterReady, studyConfigState, no])

  return {
    studyLevel, setStudyLevel, studyRatio, setStudyRatio, studyModeName, studyDirection,
    studyConfigState, studyConfigError, studyGenerating, studyError, activeStudyResult,
    isStudy, canGenerateStudy, generateStudy, invalidateStudy, resetStudy,
  }
}
