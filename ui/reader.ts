type ReaderJob = JobInfo & { key: string }
type ReaderProps = {
  t: Translate, appearanceMenu: React.ReactNode, bookId: string, no: number
  jump: ChapterJump | null, history: PanelHistory, chapterRefresh: number
  onBack(): void, onSwitchChapter(no: number): void, onOpenIllustration(edition: PanelEdition): void
  immersive: boolean, canImmersive: boolean, onToggleImmersive(): void, onExitImmersive(): void
  jobs: Record<StudioKind, ReaderJob | null>
  onStartTranslate(force: boolean): void, onStartIllustrate(): void
  onCancelJob(kind: StudioKind): void, onDismissJob(kind: StudioKind): void, onRetryJob(kind: StudioKind): void
}

function ReaderView({
  t, appearanceMenu, bookId, no, jump, history,
  onBack, onSwitchChapter, onOpenIllustration,
  immersive, canImmersive, onToggleImmersive, onExitImmersive,
  jobs, onStartTranslate, onStartIllustrate, onCancelJob, onDismissJob, onRetryJob,
  chapterRefresh,
}: ReaderProps) {
  const id = bookId
  const aliveRef = useRef(true)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const noRef = useRef(no)
  noRef.current = no
  const {
    completed, toggleCompleted, data, text, chapterReady, refresh,
    bookTitle, title, chapterPages, chapterChars, chapterPosition, prevChapter, nextChapter,
    bookmarked, bookmarkError, bookmarkBusy, toggleBookmark, resetBookmark, currentEdition, editionsLoaded,
  } = useChapter(t, id, no, history, chapterRefresh, scrollerRef, noRef)
  // 书签和搜索仅在进入阅读页时用原文定位，之后允许手动切换模式。
  const activeJump = jump && Number(jump.no) === Number(no) ? jump : null
  const [readingMode, setReadingMode] = useState<ReadingMode>(activeJump ? 'original' : history.state.mode)
  const { lookupNode, lookup, triggerLookup, handleTextSelection, closeLookup, resetLookup, invalidateLookup } =
    useReaderLookup(t, id, no, bookTitle, title, aliveRef, noRef)
  const [retellOpen, setRetellOpen] = useState(false)
  const retellButton = useRef<HTMLButtonElement>(null)
  function closeRetell() {
    setRetellOpen(false)
    retellButton.current?.focus()
  }
  const { askOpen, askButtonRef, openAsk, closeAsk, askSheetNode, invalidateAsk, resetAsk } =
    useChapterAsk(t, id, no, chapterReady, closeLookup, aliveRef, scrollerRef)

  const lastNoRef = useRef(no)
  // ---------------------------------------------------------- 派生数据
  const translation = data?.translation
  const translationBlocks = translation?.blocks ?? null
  const hasTranslation = translationBlocks !== null
  const canParallel = hasTranslation && translation?.aligned !== false
  const language = typeof data?.language === 'string' ? data.language : ''
  const isZh = language === 'zh'
  const sourceBlocks = data?.blocks ?? (text ? [text] : [])
  const translatedTitle = typeof translation?.title === 'string' ? translation.title.trim() : ''
  const canMixedZhEn = chapterReady && (isZh || hasTranslation)
  const canMixedEnZh = chapterReady && !isZh
  const canAnnotate = chapterReady && !isZh
  const chapterKey = `${id}:${no}`
  const loadingReason = data && data.error ? t('mode.whyError') : t('mode.whyLoading')
  const modeReasons = {
    original: chapterReady ? '' : loadingReason,
    parallel: !chapterReady
      ? loadingReason
      : canParallel
        ? ''
        : (hasTranslation && translation?.aligned === false
            ? t('mode.whyNotAligned')
            : (isZh ? t('mode.whyZhChapter') : t('mode.whyNeedTranslate'))),
    zh: !chapterReady
      ? loadingReason
      : hasTranslation
        ? ''
        : (isZh ? t('mode.whyZhChapter') : t('mode.whyNeedTranslate')),
    'mixed-zh-en': !chapterReady
      ? loadingReason
      : canMixedZhEn ? '' : t('mode.whyNeedTranslate'),
    'mixed-en-zh': !chapterReady
      ? loadingReason
      : canMixedEnZh ? '' : t('mode.whyNoEnglishBase'),
    annotate: !chapterReady
      ? loadingReason
      : canAnnotate ? '' : t('mode.whyNoAnnotate'),
  }
  const available = {
    original: chapterReady,
    parallel: canParallel,
    zh: hasTranslation,
    'mixed-zh-en': canMixedZhEn,
    'mixed-en-zh': canMixedEnZh,
    annotate: canAnnotate,
  }
  let safeMode = readingMode
  if (data && (!chapterReady || !available[safeMode])) safeMode = 'original'
  const effectiveMode = safeMode
  const { capturePosition, handleScroll, resetViewport } = useReaderViewport(
    scrollerRef, aliveRef, history, chapterKey, no, title, chapterReady, activeJump, text,
    readingMode, effectiveMode, history.sessions.get(no),
    canParallel && !translation?.stale && sourceBlocks.length === translationBlocks.length,
    Boolean(translatedTitle), immersive)
  const study = useChapterStudy(t, id, no, history, effectiveMode, chapterReady, capturePosition, aliveRef, noRef)
  const translateJob = jobs?.translate && jobs.translate.key === chapterKey ? jobs.translate : null
  const illustrateJob = jobs?.illustrate && jobs.illustrate.key === chapterKey ? jobs.illustrate : null
  const translateJobRunning = Boolean(translateJob && (translateJob.status === 'running' || translateJob.status === 'starting'))
  const illustrateJobRunning = Boolean(illustrateJob && (illustrateJob.status === 'running' || illustrateJob.status === 'starting'))
  const translationStatus = !chapterReady
    ? ''
    : isZh
      ? t('chapter.zhSource')
      : hasTranslation
        ? (translation?.stale === true ? t('chapter.translationStale') : t('chapter.translationReady'))
        : t('chapter.translationNone')
  const showTranslate = Boolean(data && !data.error && language !== 'zh'
    && (!hasTranslation || translation?.stale === true))

  function selectReadingMode(next: ReadingMode) {
    if (!available[next]) return
    if (next !== safeMode) capturePosition()
    history.state.mode = next
    history.flush()
    if (next === safeMode) return
    setReadingMode(next)
  }

  // ---------------------------------------------------------- 生命周期与同步
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      invalidateLookup()
      study.invalidateStudy()
      invalidateAsk()
    }
  }, [])

  // 切换章节：关闭弹层、清理学习/查词状态，并恢复本书首选模式与章节学习结果。
  useEffect(() => {
    if (lastNoRef.current === no) return
    lastNoRef.current = no
    resetAsk()
    resetLookup()
    study.resetStudy()
    resetBookmark()
    setReadingMode(history.state.mode)
    resetViewport()
  }, [no])

  // 章节或译文变化后，当前模式不可用时回退到原文。
  useEffect(() => {
    if (!data) return
    if (readingMode !== safeMode) setReadingMode(safeMode)
  }, [data, readingMode, safeMode])

  useReaderKeys(no, retellOpen, closeRetell, askOpen, closeAsk, lookup, closeLookup,
    immersive, () => { capturePosition(); onExitImmersive() }, prevChapter, nextChapter, onSwitchChapter)

  // ---------------------------------------------------------- 内容渲染
  const highlight = React.useMemo(() => activeJump && activeJump.length > 0 && text.length > 0 && effectiveMode === 'original'
    ? (() => {
        const start = Math.max(0, Math.min(text.length, Math.round(Number(activeJump.offset) || 0)))
        const end = Math.min(text.length, start + Math.max(0, Math.round(Number(activeJump.length) || 0)))
        return start < end ? { start, end } : null
      })()
    : null, [activeJump, text, effectiveMode])

  const heading = React.useMemo(() => chapterHeading(text, title || bookTitle), [text, title, bookTitle])
  const opener = data && !data.error
    ? h('header', { className: 'rk-opener' },
        h('div', { className: 'rk-opener-meta' },
          h('span', { className: 'rk-chapter-no' }, fill(t('chapter.label'), { no })),
          chapterPages
            ? h('span', { 'data-readkit-chapter-pages': '' },
                fill(t('chapter.pages'), { pages: chapterPages }))
            : null,
          chapterChars > 0
            ? h('span', null, fill(t('chapter.words'), { chars: String(chapterChars) }))
            : null,
          translationStatus ? h('span', null, translationStatus) : null,
        ),
        h('h1', { className: 'rk-opener-title' }, markedText(heading.title, heading.start, highlight)),
      )
    : null

  const alignWarning = hasTranslation && translation?.aligned === false
    ? h('div', { 'data-readkit-align-warning': '', className: 'rk-paper-note rk-paper-note-warn', role: 'status' },
        t('warning.aligned'))
    : null
  const staleWarning = hasTranslation && translation?.stale === true
    ? h('div', { 'data-readkit-stale-warning': '', className: 'rk-paper-note rk-paper-note-warn', role: 'status' },
        t('warning.stale'))
    : null
  const translateCta = showTranslate
    ? h('div', { className: 'rk-cta rk-nonimmersive', 'data-readkit-translate-cta': '' },
        h('span', { className: 'rk-cta-text' },
          hasTranslation ? t('translate.staleHint') : t('translate.hint')),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-btn-accent rk-btn-outline',
          'data-readkit-translate': '',
          disabled: translateJobRunning,
          'aria-busy': translateJobRunning ? true : undefined,
          title: t('translate.title'),
          onClick: () => {
            if (translateJobRunning) return
            if (typeof onStartTranslate === 'function') onStartTranslate(hasTranslation)
          },
        }, hasTranslation ? t('translate.retranslate') : t('translate.button')),
      )
    : null
  const bookmarkNotice = bookmarkError
    ? h('div', { className: 'rk-paper-note rk-paper-note-warn', role: 'alert' }, bookmarkError)
    : null

  const originalNode = () => h('div', {
    'data-readkit-original-text': '',
    className: 'rk-prose',
    onDoubleClick: event => effectiveMode === 'original' && !askOpen && handleTextSelection(event, 'dblclick'),
    onMouseUp: event => effectiveMode === 'original' && !askOpen && handleTextSelection(event, 'mouseup'),
  }, h(Paragraphs, { text, highlight, skip: heading.skip }))

  let contentNode = null
  if (!data) {
    contentNode = h('div', { className: 'rk-reader-empty' }, t('reader.loading'))
  } else if (data.error) {
    contentNode = h('div', { className: 'rk-reader-empty' },
      h('div', { role: 'alert' }, `${t('error')}: ${data.error}`),
      h('button', {
        type: 'button',
        className: 'rk-btn rk-btn-accent rk-btn-outline',
        style: { marginTop: 10 },
        onClick: refresh,
      }, t('common.retry')))
  } else if (effectiveMode === 'parallel' && canParallel) {
    contentNode = h(ParallelText, { sourceBlocks, translationBlocks })
  } else if (effectiveMode === 'zh' && hasTranslation) {
    contentNode = h(ChineseText, { translatedTitle, translationBlocks })
  } else if (study.isStudy) {
    contentNode = renderStudy(t, study, selectReadingMode, triggerLookup)
  } else {
    contentNode = originalNode()
  }

  const endNav = data && !data.error
    ? h('div', { 'data-readkit-end-nav': '', className: 'rk-endnav' },
        h('div', { className: 'rk-end-label' }, t('reader.end')),
        h('button', {
          type: 'button', className: 'rk-btn rk-btn-outline', 'data-readkit-mark-read': '',
          'aria-pressed': completed, onClick: toggleCompleted,
        }, completed ? t('reading.undo') : t('reading.mark')),
        h('div', { className: 'rk-end-buttons' },
          h('button', {
            type: 'button',
            'data-readkit-end-prev': '',
            disabled: !prevChapter,
            'aria-disabled': prevChapter ? undefined : 'true',
            title: prevChapter?.title || t('reader.prev'),
            onClick: () => { if (prevChapter && typeof onSwitchChapter === 'function') onSwitchChapter(prevChapter.no) },
            className: 'rk-btn rk-btn-outline',
          }, h(Icon, { name: 'chevronLeft' }), t('reader.prev')),
          h('button', {
            type: 'button',
            'data-readkit-end-next': '',
            disabled: !nextChapter,
            'aria-disabled': nextChapter ? undefined : 'true',
            title: nextChapter?.title || t('reader.next'),
            onClick: () => { if (nextChapter && typeof onSwitchChapter === 'function') onSwitchChapter(nextChapter.no) },
            className: 'rk-btn rk-btn-outline',
          }, t('reader.next'), h(Icon, { name: 'chevronRight' })),
        ),
        chapterPosition ? h('div', { className: 'rk-end-pos' }, chapterPosition) : null,
      )
    : null

  // ---------------------------------------------------------- 顶栏 / 模式 rail / 动作区
  const topBar = h('div', { className: 'rk-bar rk-reader-bar' },
    h(BackButton, {
      label: t('reader.back'),
      title: t('reader.backTitle'),
      onClick: onBack,
      'data-readkit-back': '',
    }),
    h('div', { className: 'rk-bar-context' },
      h('span', { className: 'rk-bar-title', title: heading.title }, heading.title),
      chapterPosition ? h('span', { className: 'rk-bar-meta' }, chapterPosition) : null,
    ),
    h('button', {
      type: 'button',
      className: 'rk-btn rk-iconbtn',
      'data-readkit-prev': '',
      disabled: !prevChapter,
      'aria-disabled': prevChapter ? undefined : 'true',
      title: prevChapter?.title || t('reader.prev'),
      'aria-label': prevChapter?.title || t('reader.prev'),
      onClick: () => { if (prevChapter && typeof onSwitchChapter === 'function') onSwitchChapter(prevChapter.no) },
    }, h(Icon, { name: 'chevronLeft' })),
    h('button', {
      type: 'button',
      className: 'rk-btn rk-iconbtn',
      'data-readkit-next': '',
      disabled: !nextChapter,
      'aria-disabled': nextChapter ? undefined : 'true',
      title: nextChapter?.title || t('reader.next'),
      'aria-label': nextChapter?.title || t('reader.next'),
      onClick: () => { if (nextChapter && typeof onSwitchChapter === 'function') onSwitchChapter(nextChapter.no) },
    }, h(Icon, { name: 'chevronRight' })),
    effectiveMode === 'original' && data && !data.error
      ? h('button', {
          type: 'button',
          className: 'rk-btn rk-nonimmersive',
          'data-readkit-bookmark-toggle': '',
          'aria-pressed': bookmarked ? 'true' : 'false',
          'aria-busy': bookmarkBusy ? true : undefined,
          disabled: bookmarkBusy,
          title: bookmarked ? t('bookmark.removeTitle') : t('bookmark.addTitle'),
          'aria-label': bookmarked ? t('bookmark.removeTitle') : t('bookmark.addTitle'),
          onClick: toggleBookmark,
        }, h(Icon, { name: bookmarked ? 'bookmarkFilled' : 'bookmark' }),
          h('span', { className: 'rk-btn-label' }, bookmarked ? t('bookmark.remove') : t('bookmark.add')))
      : null,
    appearanceMenu || null,
    h('button', {
      type: 'button',
      className: 'rk-btn rk-immersive',
      'data-readkit-immersive': '',
      'aria-pressed': immersive ? 'true' : 'false',
      disabled: !canImmersive,
      title: canImmersive
        ? (immersive ? t('immersive.exit') : t('immersive.enter'))
        : t('immersive.unavailable'),
      'aria-label': canImmersive
        ? (immersive ? t('immersive.exit') : t('immersive.enter'))
        : t('immersive.unavailable'),
      onClick: () => {
        if (!canImmersive) return
        capturePosition()
        if (typeof onToggleImmersive === 'function') onToggleImmersive()
      },
    }, h(Icon, { name: immersive ? 'collapse' : 'expand' }),
      h('span', { className: 'rk-btn-label rk-immersive-label' },
        immersive ? t('immersive.exit') : t('immersive.enter'))),
  )

  const modeRail = h(ReadingModes, {
    t, safeMode, available, modeReasons, selectReadingMode, immersive,
  })

  const illustrationAction = data && !data.error
    ? (currentEdition
        ? h('button', {
            type: 'button',
            className: 'rk-btn rk-btn-outline',
            'data-readkit-open-illustration': '',
            title: t('illustration.openTitle'),
            onClick: () => {
              if (typeof onOpenIllustration === 'function') onOpenIllustration(currentEdition)
            },
          }, h(Icon, { name: 'image' }), t('illustration.open'))
        : h('button', {
            type: 'button',
            className: 'rk-btn rk-btn-outline',
            'data-readkit-generate-illustration': '',
            // 列表还没读到时先占位（禁用）；有 ready 版本会随即换成“看插图本”。
            disabled: !editionsLoaded || illustrateJobRunning,
            'aria-busy': illustrateJobRunning ? true : undefined,
            title: editionsLoaded ? t('illustration.generateTitle') : t('illustration.loading'),
            onClick: () => {
              if (!editionsLoaded || illustrateJobRunning) return
              if (typeof onStartIllustrate === 'function') onStartIllustrate()
            },
          }, h(Icon, { name: 'image' }),
            illustrateJobRunning ? t('illustration.generate') : t('illustration.generate')))
    : null

  const actionStrip = h('div', {
    className: 'rk-actions',
    'data-readkit-reader-actions': '',
    role: 'group',
    'aria-label': t('reader.actions'),
  },
    h('button', {
      type: 'button',
      ref: askButtonRef,
      className: 'rk-btn rk-btn-accent rk-btn-outline',
      'data-readkit-ask': '',
      disabled: !chapterReady,
      title: !chapterReady ? t('reader.loading') : t('ask.title'),
      onClick: openAsk,
    }, h(Icon, { name: 'ask' }), t('ask.button')),
    h('button', { type: 'button', className: 'rk-btn', ref: retellButton,
      'data-readkit-retell': '', disabled: !chapterReady,
      onClick: () => setRetellOpen(true) }, t('retell.button')),
    illustrationAction,
    h('span', { className: 'rk-actions-spacer' }),
    h('button', {
      type: 'button',
      className: 'rk-btn rk-nonimmersive',
      'data-readkit-refresh': '',
      title: t('refresh.title'),
      onClick: refresh,
    }, h(Icon, { name: 'refresh' }), t('refresh.button')),
  )

  return h('div', { className: 'rk-view rk-reader' },
    topBar,
    modeRail,
    actionStrip,
    translateJob
      ? h(JobStrip, {
          t,
          type: 'translate',
          job: translateJob,
          onCancel: onCancelJob,
          onDismiss: onDismissJob,
          onRetry: onRetryJob,
        })
      : null,
    illustrateJob
      ? h(JobStrip, {
          t,
          type: 'illustrate',
          job: illustrateJob,
          onCancel: onCancelJob,
          onDismiss: onDismissJob,
          onRetry: onRetryJob,
        })
      : null,
    h('div', {
      className: 'rk-scroll rk-paper',
      ref: scrollerRef,
      onScroll: handleScroll,
      'data-readkit-scroll': '',
    },
      h('div', { className: 'rk-page' },
        opener,
        alignWarning,
        staleWarning,
        bookmarkNotice,
        translateCta,
        contentNode,
        endNav,
      ),
    ),
    lookupNode,
    askSheetNode,
    retellOpen && chapterReady && data && h(RetellSheet, {
      key: no + '/' + data.sourceHash, t, id, no, history, onClose: closeRetell,
      data: { title, blocks: sourceBlocks, sourceHash: typeof data.sourceHash === 'string' ? data.sourceHash : '' },
    }),
  )
}
