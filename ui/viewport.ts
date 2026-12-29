interface ReadingPosition {
  mode: string
  ratio: number
  block?: number
  gap?: number
  fraction?: number
}

// Find the first visible paragraph in logarithmic time, including bilingual pairs.
function readingPosition(el: HTMLElement, mode: string) {
  // Study controls without generated prose are not a new reading position.
  const blocks = el.querySelector('.rk-prose')?.children
  if (!blocks?.length) return
  const max = el.scrollHeight - el.clientHeight
  const ratio = max > 4 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 0
  const result: ReadingPosition = { ratio, mode }
  if (ratio === 0 || ratio === 1) return result
  const top = el.getBoundingClientRect().top
  let low = 0
  let high = blocks.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (blocks[middle].getBoundingClientRect().bottom <= top) low = middle + 1
    else high = middle
  }
  const rect = blocks[low]?.getBoundingClientRect()
  // A paragraph aligned with scrollIntoView can start a fraction of a
  // pixel below the viewport. Preserve gaps instead of losing the anchor.
  if (rect?.height > 0 && rect.top - top <= 100) {
    result.block = low
    result.gap = Math.max(0, rect.top - top)
    result.fraction = Math.max(0, (top - rect.top) / rect.height)
  }
  return result
}

function restoreReadingPosition(el: HTMLElement, saved: SavedPosition | undefined, mode: string, switching: boolean) {
  const proportional = (saved?.ratio || 0) * Math.max(0, el.scrollHeight - el.clientHeight)
  if (saved?.mode === mode && saved.block !== undefined && Number.isInteger(saved.block) && saved.block >= 0
      && saved.fraction !== undefined && saved.fraction >= 0 && saved.fraction <= 1) {
    const rect = el.querySelector('.rk-prose')?.children[saved.block]?.getBoundingClientRect()
    if (rect && rect.height > 0) {
      const gap = Number.isFinite(saved.gap) ? Math.max(0, Math.min(100, saved.gap ?? 0)) : 0
      const start = el.scrollTop + rect.top - el.getBoundingClientRect().top
      // A partially scrolled pair can map to just a sliver of a short
      // translation. Prefer the full paragraph if it fits at the same ratio.
      if (switching && saved.fraction * rect.height > 1 && start >= proportional
          && start + rect.height <= proportional + el.clientHeight) {
        el.scrollTop = proportional
        return
      }
      // Parallel pairs touch. A gap or a rounded-down pixel would leave
      // the previous pair visible and make it the next saved anchor.
      const target = start + Math.min(saved.fraction * rect.height, Math.max(0, rect.height - 1))
      el.scrollTop = mode === 'parallel' ? Math.max(Math.ceil(start), target) : target - gap
      return
    }
  }
  el.scrollTop = proportional
}

// Keep one outstanding frame per mounted chapter. Flush before leaving the
// page or changing mode so a delayed callback cannot update a different view.
function trackViewport(el: HTMLElement, mode: string, record: (p: ReadingPosition) => void) {
  let frame: number | undefined
  let knownTop: number | undefined
  let anchor: ReadingPosition | undefined
  let width = el.clientWidth
  // DSH can resize the sidebar after the immersive state has changed.
  // Keep the same paragraph across intermediate widths and clamping.
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (!el.clientWidth || el.clientWidth === width) return
    width = el.clientWidth
    if (!anchor) return
    restoreReadingPosition(el, anchor, mode, false)
    knownTop = el.scrollTop
  })
  resize?.observe(el)
  // A shorter view may clamp the anchor to the end. Don't replace it
  // with that synthetic scroll position until the reader actually moves.
  function restored() {
    knownTop = el.scrollTop
    anchor = readingPosition(el, mode)
  }
  function measure() {
    frame = undefined
    if (resize && width !== el.clientWidth) return
    // A forced flush before reflow may precede the scroll event or follow
    // its frame. Only the former needs a new progress revision.
    if (knownTop === el.scrollTop) return
    const position = el.clientHeight > 0 && readingPosition(el, mode)
    if (position) {
      knownTop = el.scrollTop
      anchor = position
      record(position)
    }
  }
  function flush(force = false) {
    if (frame === undefined && !force) return
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    measure()
  }
  function queue() {
    if (frame === undefined) frame = window.requestAnimationFrame(measure)
  }
  return { queue, flush, restored, disconnect: () => resize?.disconnect() }
}

// Track the active chapter, not the mounted book. Navigation flushes the old
// chapter before installing the next listener. A jump wins over saved progress.
function useReaderViewport(scrollerRef: React.RefObject<HTMLElement>, aliveRef: React.RefObject<boolean>,
  history: PanelHistory, chapterKey: string, no: number, title: string, chapterReady: boolean,
  activeJump: ChapterJump | null, text: string, readingMode: ReadingMode, effectiveMode: ReadingMode,
  studyResults: ChapterSession | undefined, aligned: boolean, translatedTitle: boolean, immersive: boolean) {
  const pendingScroll = useRef(false)
  const appliedChapterRef = useRef<string | null>(null)
  const viewportRef = useRef<ReturnType<typeof trackViewport> | null>(null)
  function capturePosition() {
    viewportRef.current?.flush(true)
    pendingScroll.current = true
  }

  function restore(el: HTMLElement) {
    const saved = history.state.positions[no]
    let target = saved
    // Positions use DOM child indices. Only the original and translated
    // views can include a standalone title before the aligned paragraphs.
    function offset(mode: string | undefined) {
      if (mode === 'parallel') return 0
      if (mode === 'zh') return Number(translatedTitle)
      if (mode === 'original') return Number(/^\s*#[ \t]+[^\r\n]*\r?\n[ \t]*\r?\n/.test(text))
    }
    if (aligned && saved?.block !== undefined && saved.mode !== effectiveMode) {
      const from = offset(saved.mode), to = offset(effectiveMode)
      if (from !== undefined && to !== undefined && saved.block >= from) {
        target = { ...saved, mode: effectiveMode, block: saved.block - from + to }
      }
    }
    restoreReadingPosition(el, target, effectiveMode, target !== saved)
    if (saved) viewportRef.current?.restored()
  }

  function handleScroll() {
    if (appliedChapterRef.current === chapterKey) viewportRef.current?.queue()
  }

  useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!chapterReady || !el) return
    const viewport = trackViewport(el, effectiveMode, pos => history.record(no, title, pos))
    viewportRef.current = viewport
    function flush() {
      viewport.flush()
      history.flush()
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      viewport.disconnect()
      viewportRef.current = null
      flush()
    }
  }, [history, chapterReady, no, title, effectiveMode])

  useLayoutEffect(() => {
    if (chapterReady) history.record(no, title)
  }, [history, chapterReady, no, title])

  // 章节数据到达后恢复阅读位置：跳转命中优先，其次上次停留比例，否则回到章首。
  // 用 layout effect 在首次绘制前完成定位，避免用户/测试随后主动滚动时被异步回调覆盖。
  useLayoutEffect(() => {
    if (!chapterReady) return
    if (appliedChapterRef.current === chapterKey) return
    appliedChapterRef.current = chapterKey
    const el = scrollerRef.current
    if (!el) return
    if (activeJump && activeJump.length > 0) {
      const mark = el.querySelector('[data-readkit-hit]')
      if (mark) {
        const view = el.getBoundingClientRect()
        const rect = mark.getBoundingClientRect()
        const delta = rect.top - view.top
        el.scrollTop = Math.max(0,
          el.scrollTop + delta - Math.max(0, el.clientHeight - rect.height) / 2)
      }
      return
    }
    if (activeJump && activeJump.offset >= 0 && text.length > 0) {
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      const ratio = Math.max(0, Math.min(1, activeJump.offset / text.length))
      el.scrollTop = ratio * max
      return
    }
    restore(el)
  }, [chapterReady, chapterKey, activeJump, text])

  // Reuse the last readable anchor even across several empty study views.
  useLayoutEffect(() => {
    if (!pendingScroll.current) return
    pendingScroll.current = false
    if (!aliveRef.current) return
    const el = scrollerRef.current
    if (el && chapterReady) restore(el)
  }, [readingMode, studyResults, immersive])

  function resetViewport() {
    pendingScroll.current = false
    appliedChapterRef.current = null
  }
  return { capturePosition, handleScroll, resetViewport }
}
