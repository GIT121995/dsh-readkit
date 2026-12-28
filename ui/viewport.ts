interface ReadingPosition {
  mode: string
  ratio: number
  block?: number
  gap?: number
  fraction?: number
}

// Find the first visible paragraph in logarithmic time, including bilingual pairs.
function readingPosition(el: HTMLElement, mode: string) {
  const max = el.scrollHeight - el.clientHeight
  const ratio = max > 4 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 0
  const result: ReadingPosition = { ratio, mode }
  if (ratio === 0 || ratio === 1) return result
  const blocks = el.querySelector('.rk-prose')?.children
  if (!blocks?.length) return result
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

function restoreReadingPosition(el: HTMLElement, saved: SavedPosition | undefined, mode: string) {
  if (saved?.mode === mode && saved.block !== undefined && Number.isInteger(saved.block) && saved.block >= 0
      && saved.fraction !== undefined && saved.fraction >= 0 && saved.fraction <= 1) {
    const rect = el.querySelector('.rk-prose')?.children[saved.block]?.getBoundingClientRect()
    if (rect && rect.height > 0) {
      const gap = Number.isFinite(saved.gap) ? Math.max(0, Math.min(100, saved.gap ?? 0)) : 0
      el.scrollTop += rect.top - el.getBoundingClientRect().top + saved.fraction * rect.height - gap
      return
    }
  }
  el.scrollTop = (saved?.ratio || 0) * Math.max(0, el.scrollHeight - el.clientHeight)
}

// Keep one outstanding frame per mounted chapter. Flush before leaving the
// page or changing mode so a delayed callback cannot update a different view.
function trackViewport(el: HTMLElement, mode: string, record: (p: ReadingPosition) => void) {
  let frame: number | undefined
  function measure() {
    frame = undefined
    if (el.clientHeight > 0) record(readingPosition(el, mode))
  }
  function flush() {
    if (frame === undefined) return
    window.cancelAnimationFrame(frame)
    measure()
  }
  function queue() {
    if (frame === undefined) frame = window.requestAnimationFrame(measure)
  }
  return { queue, flush }
}

// Track the active chapter, not the mounted book. Navigation flushes the old
// chapter before installing the next listener. A jump wins over saved progress.
function useReaderViewport(scrollerRef: React.RefObject<HTMLElement>, aliveRef: React.RefObject<boolean>,
  history: PanelHistory, chapterKey: string, no: number, title: string, chapterReady: boolean,
  activeJump: ChapterJump | null, text: string, readingMode: ReadingMode, effectiveMode: ReadingMode,
  studyResults: ChapterSession | undefined) {
  const pendingScroll = useRef<number | null>(null)
  const appliedChapterRef = useRef<string | null>(null)
  const viewportRef = useRef<ReturnType<typeof trackViewport> | null>(null)
  function capturePosition() {
    viewportRef.current?.flush()
    const el = scrollerRef.current
    pendingScroll.current = el ? Math.max(0, el.scrollTop) : null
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
    restoreReadingPosition(el, history.state.positions[no], effectiveMode)
  }, [chapterReady, chapterKey, activeJump, text])

  // 切换阅读模式/方向/生成结果时保持阅读位置（保持同一滚动偏移，超出新内容时贴底）。
  useLayoutEffect(() => {
    if (pendingScroll.current === null) return
    const target = pendingScroll.current
    pendingScroll.current = null
    if (!aliveRef.current) return
    const el = scrollerRef.current
    if (!el) return
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    el.scrollTop = Math.min(Math.max(0, target), max)
  }, [readingMode, studyResults])

  function resetViewport() {
    pendingScroll.current = null
    appliedChapterRef.current = null
  }
  return { capturePosition, handleScroll, resetViewport }
}
