// The reader is keyed by book. Only the visible chapter is kept for the
// return from an illustration. Never reuse a response for another number.
type PanelEdition = Record<string, unknown> & { url: string }
function textBlocks(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string')
}

type ChapterPayload = Record<string, unknown> & {
  no: number, blocks?: string[], translation?: Record<string, unknown> & { blocks: string[] }
}

// Validate paragraph arrays once at the transport boundary, never on scroll or input.
function chapterPayload(value: unknown, no: number): ChapterPayload {
  if (!panelRecord(value)) throw new Error('Invalid chapter')
  const { blocks, translation, ...rest } = value
  const chapter: ChapterPayload = { ...rest, no }
  if (textBlocks(blocks)) chapter.blocks = blocks
  if (panelRecord(translation) && textBlocks(translation.blocks)) {
    chapter.translation = { ...translation, blocks: translation.blocks }
  }
  return chapter
}

function useChapter(t: Translate, id: string, no: number, history: PanelHistory,
  chapterRefresh: number, scrollerRef: React.RefObject<HTMLElement>, noRef: React.RefObject<number>) {
  const [, refreshCompletion] = useState(0)
  const completed = history.state.completed.has(no)
  function toggleCompleted() {
    if (completed) history.state.completed.delete(no)
    else history.state.completed.add(no)
    history.flush()
    refreshCompletion(value => value + 1)
  }
  // Keep just the visible chapter in memory while its illustration is open.
  // The normal fetch still revalidates it on return.
  const [result, setResult] = useState(() => history.lastChapter?.no === no ? history.lastChapter : null)
  const [reloads, setReloads] = useState(0)
  const [book, setBook] = useState<Contents | null>(null)
  const [bookmarks, setBookmarks] = useState<PanelBookmark[]>([])
  const [bookmarkBusy, setBookmarkBusy] = useState(false)
  const [bookmarkError, setBookmarkError] = useState('')
  const [editions, setEditions] = useState<Record<string, unknown>[]>([])
  const [editionsLoaded, setEditionsLoaded] = useState(false)
  const data = result && result.no === no ? result : null
  const text = typeof data?.text === 'string' ? data.text : ''
  const chapterReady = Boolean(data && !data.error)
  useLayoutEffect(() => {
    if (chapterReady) history.lastChapter = data
  }, [chapterReady, history, data])

  const toc = book?.toc ?? []
  const tocIndex = toc.findIndex(item => Number(item.no) === Number(no))
  const currentToc = tocIndex >= 0 ? toc[tocIndex] : null
  const bookTitle = typeof book?.title === 'string' && book.title ? book.title : id
  const title = (typeof data?.title === 'string' && data.title)
    ? data.title
    : (typeof currentToc?.title === 'string' ? currentToc.title : '')
  const chapterPages = currentToc?.pages ?? ''
  const chapterChars = Number(currentToc?.chars ?? data?.chars ?? 0)
  const chapterPosition = tocIndex >= 0 ? `${tocIndex + 1} / ${toc.length}` : ''
  const prevChapter = tocIndex > 0 ? toc[tocIndex - 1] : null
  const nextChapter = tocIndex >= 0 && tocIndex < toc.length - 1 ? toc[tocIndex + 1] : null
  const bookmarked = bookmarks.some(item => Number(item.no) === Number(no))
  const chapterEditions = editions.filter((item): item is PanelEdition => (
    item && Number(item.chapterNo) === Number(no)
    && (item.status === undefined || item.status === 'ready')
    && typeof item.url === 'string' && item.url.length > 0
  ))
  const currentEdition = chapterEditions.reduce<PanelEdition | null>((best, item) => (
    !best || editionVersionOf(item) >= editionVersionOf(best) ? item : best
  ), null)

  useEffect(() => readerRequest(`/readkit/api/chapter?id=${encodeURIComponent(id)}&no=${no}`,
    value => setResult(chapterPayload(value, no)),
    () => setResult(previous => previous && previous.no === no && !previous.error
      ? previous : { no, error: t('error') })),
  [id, no, reloads, chapterRefresh])

  useEffect(() => readerRequest(`/readkit/api/book?id=${encodeURIComponent(id)}`, value => setBook(contentsOf(value))), [id, reloads])

  useEffect(() => readerRequest(`/readkit/api/bookmarks?id=${encodeURIComponent(id)}`,
    value => setBookmarks(bookmarksOf(value))),
  [id, reloads])

  useEffect(() => {
    setEditionsLoaded(false)
    return readerRequest(`/readkit/api/illustrated?id=${encodeURIComponent(id)}`,
      value => setEditions(editionsOf(value)),
      undefined, () => setEditionsLoaded(true))
  }, [id, reloads, chapterRefresh])

  function refresh() {
    setBookmarkError('')
    setReloads(value => value + 1)
  }

  async function toggleBookmark() {
    if (bookmarkBusy) return
    setBookmarkError('')
    setBookmarkBusy(true)
    const chapterNo = no
    try {
      if (bookmarked) {
        const response = await fetch(
          `/readkit/api/bookmarks?id=${encodeURIComponent(id)}&no=${encodeURIComponent(chapterNo)}`,
          { method: 'DELETE' })
        const value: unknown = await response.json().catch(() => null)
        if (!response.ok || !panelRecord(value) || !value.ok) throw new Error('bookmark delete failed')
        setBookmarks(list => list.filter(item => Number(item.no) !== Number(chapterNo)))
      } else {
        const el = scrollerRef.current
        const maxScroll = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
        const ratio = maxScroll > 0 && el
          ? Math.min(1, Math.max(0, el.scrollTop / maxScroll))
          : 0
        const offset = Math.round(ratio * text.length)
        const response = await fetch('/readkit/api/bookmarks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, no: chapterNo, offset }),
        })
        const value: unknown = await response.json().catch(() => null)
        if (!response.ok || !panelRecord(value) || !value.ok || !validBookmarkRow(value.bookmark)) {
          throw new Error('bookmark create failed')
        }
        const bookmark = value.bookmark
        setBookmarks(list => {
          const next = list.filter(item => Number(item.no) !== Number(chapterNo))
          next.push(bookmark)
          next.sort((a, b) => Number(a.no) - Number(b.no))
          return next
        })
      }
    } catch (error) {
      if (noRef.current === chapterNo) setBookmarkError(t('bookmark.failed'))
    } finally {
      if (noRef.current === chapterNo) setBookmarkBusy(false)
    }
  }

  function resetBookmark() {
    setBookmarkBusy(false)
    setBookmarkError('')
  }
  return {
    completed, toggleCompleted, data, text, chapterReady, refresh,
    bookTitle, title, chapterPages, chapterChars, chapterPosition, prevChapter, nextChapter,
    bookmarked, bookmarkError, bookmarkBusy, toggleBookmark, resetBookmark, currentEdition, editionsLoaded,
  }
}
