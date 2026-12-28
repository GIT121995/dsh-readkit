declare const useCallback: typeof React.useCallback
interface PanelSidebar {
  openTab(kind: string): unknown
  enterFullscreen?(): void | PromiseLike<unknown>
  exitFullscreen?(): void | PromiseLike<unknown>
  isFullscreen?(): boolean
}

/** 顶层单面板：视图栈 + 面板内任务的轮询与沉浸阅读状态。 */
function ReadkitPanel({ t, sidebarRight }: { t: Translate, sidebarRight: PanelSidebar }) {
  const importJob = useBookImport(t)
  const { current, histories, goBack, pushFrame, openBook, openChapter, switchChapter,
    openIllustration, showCompletedEdition } = useNavigation()
  const { aliveRef, jobs, chapterRefresh, startTranslate, startIllustrate, cancelJob, dismissJob, retryJob } =
    useStudioJobs(t, current, showCompletedEdition)
  const [immersive, setImmersive] = useState(false)
  const [themeChoice, setThemeChoice] = useState(storedTheme)
  const [fontSize, setFontSize] = useState(() => storedStep('readkit.fontScale', FONT_SCALE_STEPS))
  const [paragraphGap, setParagraphGap] = useState(() => storedStep('readkit.paragraphGap', PARAGRAPH_GAP_STEPS))
  const hostDark = useHostDark()
  const theme = themeChoice || (hostDark ? 'night' : 'paper')
  const chooseTheme = useCallback((value: Theme) => {
    if (!THEME_VALUES.includes(value)) return
    setThemeChoice(value)
    writeStorage('readkit.theme', value)
  }, [])
  const chooseFontSize = useCallback((next: number) => {
    const index = Math.max(0, Math.min(FONT_SCALE_STEPS.length - 1, Number(next)))
    setFontSize(index)
    writeStorage('readkit.fontScale', FONT_SCALE_STEPS[index])
  }, [])
  const chooseParagraphGap = useCallback((next: number) => {
    const index = Math.max(0, Math.min(PARAGRAPH_GAP_STEPS.length - 1, Number(next)))
    setParagraphGap(index)
    writeStorage('readkit.paragraphGap', PARAGRAPH_GAP_STEPS[index])
  }, [])
  const [readingWarning, setReadingWarning] = useState<ReadingWarning>('')
  const immersiveRef = useRef(immersive)
  const prevViewRef = useRef(current.view)
  immersiveRef.current = immersive

  // ---------------------------------------------------------- 沉浸阅读
  const canImmersive = Boolean(sidebarRight
    && typeof sidebarRight.enterFullscreen === 'function'
    && typeof sidebarRight.exitFullscreen === 'function')
  const readFullscreen = useCallback(() => {
    try {
      if (sidebarRight && typeof sidebarRight.isFullscreen === 'function') {
        const value = sidebarRight.isFullscreen()
        if (typeof value === 'boolean') return value
      }
    } catch { /* ignore */ }
    return undefined
  }, [sidebarRight])
  const syncImmersive = useCallback((fallback?: boolean) => {
    const value = readFullscreen()
    if (typeof value === 'boolean') {
      immersiveRef.current = value
      setImmersive(value)
    } else if (typeof fallback === 'boolean') {
      immersiveRef.current = fallback
      setImmersive(fallback)
    }
  }, [readFullscreen])

  useEffect(() => {
    syncImmersive()
    if (typeof window === 'undefined') return undefined
    const onResize = () => syncImmersive()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [syncImmersive])

  // 离开阅读器时如果仍处于全屏，则退出全屏（返回目录/书架/插图本都一样）。
  useEffect(() => {
    const previous = prevViewRef.current
    prevViewRef.current = current.view
    if (previous === 'reader' && current.view !== 'reader') {
      const state = readFullscreen()
      if (state === true || (state === undefined && immersiveRef.current)) {
        try {
          const value = sidebarRight && typeof sidebarRight.exitFullscreen === 'function'
            ? sidebarRight.exitFullscreen?.()
            : undefined
          if (value && typeof value.then === 'function') Promise.resolve(value).catch(() => {})
        } catch { /* ignore */ }
        immersiveRef.current = false
        setImmersive(false)
      }
    }
  }, [current.view, sidebarRight, readFullscreen])

  function toggleImmersive() {
    if (!canImmersive) return
    const intended = !immersiveRef.current
    try {
      const value = intended
        ? sidebarRight.enterFullscreen?.()
        : sidebarRight.exitFullscreen?.()
      immersiveRef.current = intended
      setImmersive(intended)
      const resync = () => { if (aliveRef.current) syncImmersive(intended) }
      if (value && typeof value.then === 'function') {
        Promise.resolve(value).then(resync, resync)
      }
      nextFrame(resync)
    } catch {
      syncImmersive(!intended)
    }
  }

  function exitImmersive() {
    if (!canImmersive) return
    try {
      const value = sidebarRight.exitFullscreen?.()
      immersiveRef.current = false
      setImmersive(false)
      const resync = () => { if (aliveRef.current) syncImmersive(false) }
      if (value && typeof value.then === 'function') {
        Promise.resolve(value).then(resync, resync)
      }
      nextFrame(resync)
    } catch { /* ignore */ }
  }

  const appearanceMenu = h(AppearanceMenu, {
    t,
    theme,
    fontSize,
    paragraphGap,
    onSelectTheme: chooseTheme,
    onFontSize: chooseFontSize,
    onParagraphGap: chooseParagraphGap,
  })

  // ---------------------------------------------------------- 视图
  let viewNode = null
  if (current.view === 'book') {
    viewNode = h(BookView, {
      key: `book:${current.bookId}`,
      t,
      appearanceMenu,
      bookId: current.bookId,
      lastNo: current.history.state.last,
      history: current.history,
      onForget: () => {
        current.history.forget()
        histories.current.delete(current.historyKey)
      },
      onBack: goBack,
      onOpenChapter: openChapter,
    })
  } else if (current.view === 'reader') {
    viewNode = h(ReaderView, {
      key: `reader:${current.bookId}`,
      t,
      appearanceMenu,
      bookId: current.bookId,
      no: current.no,
      jump: current.jump || null,
      history: current.history,
      onBack: goBack,
      onSwitchChapter: switchChapter,
      onOpenIllustration: openIllustration,
      immersive,
      canImmersive,
      onToggleImmersive: toggleImmersive,
      onExitImmersive: exitImmersive,
      jobs,
      onStartTranslate: startTranslate,
      onStartIllustrate: startIllustrate,
      onCancelJob: cancelJob,
      onDismissJob: dismissJob,
      onRetryJob: retryJob,
      chapterRefresh,
    })
  } else if (current.view === 'illustration') {
    viewNode = h(IllustrationView, {
      key: `illustration:${current.bookId}:${current.no}:${current.edition?.edition || current.edition?.url || ''}`,
      t,
      edition: current.edition,
      onBack: goBack,
    })
  } else if (current.view === 'wordbook') {
    viewNode = h(WordbookView, { key: 'wordbook', t, onBack: goBack })
  } else if (current.view === 'review') {
    viewNode = h(ReviewView, { key: 'review', t, onBack: goBack })
  } else {
    viewNode = h(ShelfView, {
      key: 'shelf', importJob,
      t,
      appearanceMenu,
      histories: histories.current,
      onWarning: setReadingWarning,
      onOpenBook: openBook,
      onOpenWordbook: () => pushFrame({ view: 'wordbook' }),
      onOpenReview: () => pushFrame({ view: 'review' }),
    })
  }

  return h('div', {
    className: 'rk-root',
    'data-readkit-panel': '',
    'data-readkit-view': current.view,
    'data-readkit-immersive-state': immersive ? 'on' : 'off',
    'data-readkit-theme': theme,
    'data-readkit-font-scale': String(FONT_SCALE_STEPS[fontSize]),
    'data-readkit-paragraph-gap': String(PARAGRAPH_GAP_STEPS[paragraphGap]),
    style: {
      '--rk-font-scale': String(FONT_SCALE_STEPS[fontSize]),
      '--rk-para-gap': `${PARAGRAPH_GAP_STEPS[paragraphGap]}em`,
    },
  },
    h('style', null, CSS_TEXT),
    readingWarning ? h('div', { className: 'rk-warning', role: 'status', 'data-readkit-save-warning': '' },
      t(readingWarning)) : null,
    viewNode,
  )
}
