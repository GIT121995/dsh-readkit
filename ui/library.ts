type PanelHistory = ReturnType<typeof readingHistory>
type LibraryBook = ShelfBook & { title?: string | null, done?: unknown }
type ChapterRow = { no: number, title?: unknown, pages?: unknown, chars?: unknown, done?: unknown }
type ChapterJump = { no: number, offset: number, length: number }
type PanelBookmark = ChapterRow & { offset: number, excerpt?: unknown }
type SearchHit = ChapterRow & ChapterJump & { before?: unknown, after?: unknown, line?: unknown, match?: unknown }
type Contents = { title?: unknown, toc: ChapterRow[] }

function libraryBook(row: unknown): row is LibraryBook {
  return panelRecord(row) && typeof row.id === 'string' && typeof row.chapters === 'number'
    && (row.title == null || typeof row.title === 'string')
    && (row.readingKey == null || typeof row.readingKey === 'string')
    && (row.reading == null || panelRecord(row.reading))
}

function chapterRow(row: unknown): row is ChapterRow {
  return panelRecord(row) && typeof row.no === 'number'
}

function contentsOf(value: unknown): Contents {
  if (!panelRecord(value) || !Array.isArray(value.toc)) throw new Error('Invalid book')
  return { title: value.title, toc: value.toc.filter(chapterRow) }
}

function editionsOf(value: unknown): Record<string, unknown>[] {
  return panelRecord(value) && Array.isArray(value.editions) ? value.editions.filter(panelRecord) : []
}

function validBookmarkRow(row: unknown): row is PanelBookmark {
  return chapterRow(row) && 'offset' in row && typeof row.offset === 'number'
}

function bookmarksOf(value: unknown): PanelBookmark[] {
  if (!panelRecord(value) || !Array.isArray(value.bookmarks)) return []
  return value.bookmarks.filter(validBookmarkRow)
}

async function removeFromLibrary(id: string, t: Translate) {
  let response
  try {
    response = await fetch(`/readkit/api/remove?id=${encodeURIComponent(id)}`, { method: 'POST' })
  } catch {
    throw new Error(t('book.removeFailed'))
  }
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok || !panelRecord(data) || !data.ok) {
    const message = panelRecord(data) && typeof data.error === 'string' ? data.error.trim() : ''
    throw new Error(message || t('book.removeFailed'))
  }
}

// Keep the request and its outcome alive when navigating away from the shelf.
/** 书架：所有书 + 进度 + 添加书籍。 */
function ShelfView({ t, importJob, appearanceMenu, histories, onWarning, onOpenBook, onOpenWordbook, onOpenReview }: {
  t: Translate, importJob: ReturnType<typeof useBookImport>, appearanceMenu: React.ReactNode
  histories: ReadingHistories, onWarning(key: ReadingWarning): void
  onOpenBook(book: RecentBook, no?: number): void, onOpenWordbook(): void, onOpenReview(): void
}) {
  const [books, setBooks] = useState<RecentBook[] | null>(null)
  const [inPackage, setInPackage] = useState(false)
  const [failed, setFailed] = useState('')
  const { importing, importError, added, setAdded, reloads, addBook } = importJob
  const [removing, setRemoving] = useState('')
  const [removeError, setRemoveError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    fetch('/readkit/api/books')
      .then((response): Promise<unknown> => response.json())
      .then(data => {
        if (!live) return
        if (!panelRecord(data) || !Array.isArray(data.books)) throw new Error(t('book.loadFailed'))
        if (data.readingUnavailable) onWarning('reading.saveFailed')
        setBooks(data.books.filter(libraryBook).map(book => {
          const key = book.readingKey || book.id
          let history = histories.get(key)
          if (!history) {
            history = readingHistory(book, onWarning, histories)
            histories.set(key, history)
          }
          return { ...book, history }
        }))
        setInPackage(Boolean(data.inPackage))
        setFailed('')
      })
      .catch((error: unknown) => { if (live) setFailed(String(error)) })
    return () => { live = false }
  }, [reloads])

  async function removeBook(book: RecentBook) {
    if (!book || !book.id || removing) return
    const id = String(book.id)
    const title = String(book.title ?? id)
    const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(fill(t('book.removeConfirm'), { title }))
      : false
    if (!confirmed) return
    setRemoveError('')
    setRemoving(id)
    try {
      await removeFromLibrary(id, t)
      book.history.forget()
      histories.delete(book.readingKey || id)
      setBooks(previous => Array.isArray(previous)
        ? previous.filter(item => item && item.id !== id)
        : previous)
      setAdded(current => (current && current.id === id ? null : current))
    } catch (error) {
      setRemoveError(String(error instanceof Error ? error.message : error) || t('book.removeFailed'))
    } finally {
      setRemoving('')
    }
  }

  const { scans } = importJob
  if (scans.current) return h(ScanReader, { t, scans, job: scans.current, key: scans.current.id })
  const recent = books?.reduce<RecentBook | null>((best, book) => {
    const state = book.history.state
    return state.last && (!best || state.updated > best.history.state.updated) ? book : best
  }, null)
  const status = importing
    ? fill(t('import.progress'), { name: importing })
    : added
      ? fill(t('import.success'), { title: added.title ?? added.name, chapters: added.chapters ?? 0 })
      : ''

  return h('div', { className: 'rk-view', 'data-readkit-shelf': '' },
    h('div', { className: 'rk-bar rk-bar-wrap' },
      h('div', { className: 'rk-bar-context' },
        h('span', { className: 'rk-shelf-title' }, t('tab.title'))),
      h('div', { className: 'rk-bar-actions' },
        appearanceMenu || null,
        h('button', {
          type: 'button',
          className: 'rk-btn',
          'data-readkit-wordbook-open': '',
          onClick: onOpenWordbook,
        }, h(Icon, { name: 'wordbook' }), t('learning.wordbook')),
        h('button', {
          type: 'button',
          className: 'rk-btn',
          'data-readkit-review-open': '',
          onClick: onOpenReview,
        }, h(Icon, { name: 'cards' }), t('learning.review')),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-btn-accent rk-btn-outline',
          disabled: Boolean(importing),
          'aria-busy': Boolean(importing),
          title: t('import.formats'),
          onClick: () => fileInput.current?.click(),
        }, h(Icon, { name: 'plus' }), importing ? t('import.busy') : t('import.button')),
      ),
    ),
    h('input', {
      ref: fileInput,
      type: 'file',
      accept: ACCEPT,
      style: { display: 'none' },
      'aria-hidden': 'true',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) addBook(file)
      },
    }),
    (inPackage || status || importError || added?.warnings?.length || removeError)
      ? h('div', { className: 'rk-messages' },
          inPackage ? h('div', { className: 'rk-warning', role: 'status' }, t('shelf.upgradeRisk')) : null,
          status ? h('div', { className: 'rk-status', role: 'status' }, status) : null,
          added?.warnings?.length
            ? h('div', { role: 'alert' },
                added.warnings.map((warning, index) => h('div', {
                  key: `${warning}-${index}`,
                  className: 'rk-warning',
                }, t(WARNING_KEYS[String(warning)] ?? 'import.warnOther'))))
            : null,
          importError
            ? h('div', { className: 'rk-error', role: 'alert' }, `${t('import.failed')}: ${importError}`)
            : null,
          removeError
            ? h('div', { 'data-readkit-remove-error': '', className: 'rk-error', role: 'alert' }, removeError)
            : null,
        )
      : null,
    h('div', { className: 'rk-scroll' },
      h('div', { className: 'rk-ui-page' },
        scans.jobs.map(job => h('section', { key: job.id, className: 'rk-scan-card' },
          h('button', { type: 'button', className: 'rk-book-main', 'data-readkit-scan-open': job.id,
            onClick: () => scans.select(job.id) },
            h('span', { className: 'rk-book-title' }, job.name),
            h('span', { className: 'rk-book-meta' }, t('scan.open') + ' ›')),
          h(ScanProgress, { t, scans, job }))),
        recent && !failed ? h(ResumeCard, { t, recent, onOpenBook }) : null,
        failed
          ? h('div', { className: 'rk-error' }, `${t('error')}: ${failed}`)
          : books === null
            ? h('div', { className: 'rk-note' }, t('shelf.loading'))
            : books.length === 0 && !scans.jobs.length
              ? h('div', { className: 'rk-empty' }, t('shelf.empty'))
              : h('div', { className: 'rk-book-list' }, books.map(book => {
                  const read = book.history.state.completed.size
                  const percent = book.chapters ? Math.round((read / book.chapters) * 100) : 0
                  return h('div', { key: book.id, className: 'rk-book-row' },
                    h('button', {
                      type: 'button',
                      className: 'rk-book-main',
                      'data-readkit-open-book': book.id,
                      onClick: () => onOpenBook(book),
                      title: String(book.title ?? book.id),
                    },
                      h('span', { className: 'rk-book-line' },
                        h('span', { className: 'rk-book-title' }, String(book.title ?? book.id)),
                      ),
                      h('span', { className: 'rk-book-stats rk-book-meta' },
                        h('span', { 'data-readkit-read-count': '' }, fill(t('reading.count'), { read, total: book.chapters })),
                        h('span', { 'data-readkit-note-count': '' }, fill(t('reading.notes'), { notes: book.done })),
                      ),
                      h('span', { className: 'rk-book-progress' },
                        h('span', {
                          className: 'rk-progress-fill',
                          style: { width: `${Math.max(0, Math.min(100, percent))}%` },
                        })
                      ),
                    ),
                    h('button', {
                      type: 'button',
                      className: 'rk-btn rk-btn-danger-ghost',
                      'data-readkit-remove-book': book.id,
                      disabled: Boolean(removing),
                      title: t('book.removeTitle'),
                      onClick: () => removeBook(book),
                    }, removing === book.id ? t('book.removing') : t('book.remove')),
                  )
                })),
      ),
    ),
  )
}

/** 一本书：目录、全书搜索、书签与章节列表；点章节进入阅读器。 */
function BookView({ t, appearanceMenu, bookId, history, onForget, lastNo, onBack, onOpenChapter }: {
  t: Translate, appearanceMenu: React.ReactNode, bookId: string, history: PanelHistory
  lastNo?: number | null, onForget(): void, onBack(): void
  onOpenChapter(no: number, jump: ChapterJump | null): void
}) {
  const [book, setBook] = useState<Contents | null>(null)
  useLayoutEffect(() => { history.lastChapter = null }, [history])
  const [bookError, setBookError] = useState('')
  const [bookmarks, setBookmarks] = useState<PanelBookmark[]>([])
  const [reloads, setReloads] = useState(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchHit[] | null>(null)
  const [searchTotal, setSearchTotal] = useState(0)
  const [searchTruncated, setSearchTruncated] = useState(false)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [illustratedNos, setIllustratedNos] = useState(() => new Set<number>())
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<number | null>(null)
  const cancelSearch = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelSearch.current?.(), [bookId])
  const loadedRef = useRef(false)

  useEffect(() => {
    setBookError('')
    return readerRequest(`/readkit/api/book?id=${encodeURIComponent(bookId)}`, value => setBook(contentsOf(value)), () => setBookError(t('book.loadFailed')))
  }, [bookId, reloads])

  useEffect(() => readerRequest(`/readkit/api/bookmarks?id=${encodeURIComponent(bookId)}`,
    data => setBookmarks(bookmarksOf(data))),
  [bookId, reloads])

  useEffect(() => readerRequest(`/readkit/api/illustrated?id=${encodeURIComponent(bookId)}`, data => {
    const next = new Set<number>()
    for (const item of editionsOf(data)) {
      if (item.status !== undefined && item.status !== 'ready') continue
      const chapterNo = Number(item.chapterNo)
      if (Number.isFinite(chapterNo)) next.add(chapterNo)
    }
    setIllustratedNos(next)
  }), [bookId, reloads])

  // 从阅读器回到目录时定位到刚读的章节。
  useEffect(() => {
    if (!book || lastNo === null || lastNo === undefined || loadedRef.current) return
    loadedRef.current = true
    const row = listRef.current?.querySelector<HTMLElement>(`[data-chapter="${lastNo}"]`)
    if (!row) return
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' })
    if (typeof row.focus === 'function') row.focus({ preventScroll: true })
  }, [book, lastNo])

  const cancelDebounce = () => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
  }

  const resetSearch = () => {
    cancelSearch.current?.()
    cancelDebounce()
    setResults(null)
    setSearchTotal(0)
    setSearchTruncated(false)
    setSearching(false)
    setSearchFailed(false)
  }

  const runSearch = (raw: string) => {
    const q = String(raw ?? '').trim()
    cancelDebounce()
    if (!q) {
      resetSearch()
      return
    }
    cancelSearch.current?.()
    setSearching(true)
    setSearchFailed(false)
    cancelSearch.current = readerRequest(`/readkit/api/search?id=${encodeURIComponent(bookId)}&q=${encodeURIComponent(q)}`, data => {
      if (!panelRecord(data)) throw new Error('Invalid search')
      const list = Array.isArray(data.results) ? data.results.filter((row: unknown): row is SearchHit =>
        chapterRow(row) && 'offset' in row && typeof row.offset === 'number' &&
        'length' in row && typeof row.length === 'number') : []
      setResults(list)
      setSearchTotal(typeof data?.total === 'number' ? data.total : list.length)
      setSearchTruncated(Boolean(data?.truncated))
      setSearching(false)
    }, () => {
      setResults(null)
      setSearching(false)
      setSearchFailed(true)
    })
  }

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      resetSearch()
      return
    }
    // 输入变化后旧请求的结果作废，300ms 后再自动搜索。
    cancelSearch.current?.()
    setSearching(false)
    setSearchFailed(false)
    const handle = setTimeout(() => {
      if (debounceRef.current === handle) debounceRef.current = null
      runSearch(trimmed)
    }, 300)
    debounceRef.current = handle
    return () => {
      clearTimeout(handle)
      if (debounceRef.current === handle) debounceRef.current = null
    }
  }, [query])

  async function removeBook() {
    if (removing) return
    const title = String(book?.title ?? bookId)
    const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(fill(t('book.removeConfirm'), { title }))
      : false
    if (!confirmed) return
    setRemoveError('')
    setRemoving(true)
    try {
      await removeFromLibrary(bookId, t)
      onForget()
      onBack()
    } catch (error) {
      setRemoveError(String(error instanceof Error ? error.message : error) || t('book.removeFailed'))
    } finally {
      setRemoving(false)
    }
  }

  const toc = Array.isArray(book?.toc) ? book.toc : []
  const doneCount = toc.filter(item => history.state.completed.has(item.no)).length
  const trimmed = query.trim()
  const bookmarkNos = new Set(bookmarks.map(item => Number(item.no)))

  let searchNode = null
  if (trimmed) {
    if (searching) {
      searchNode = h('div', { className: 'rk-status', role: 'status' }, t('search.searching'))
    } else if (searchFailed) {
      searchNode = h('div', { className: 'rk-error', role: 'alert' }, t('search.failed'))
    } else if (results !== null) {
      if (results.length === 0) {
        searchNode = h('div', { className: 'rk-status' }, t('search.empty'))
      } else {
        searchNode = h('div', null,
          h('div', { className: 'rk-status' },
            fill(t('search.results'), { count: searchTotal })),
          searchTruncated
            ? h('div', { className: 'rk-status' },
                fill(t('search.truncated'), { shown: results.length, total: searchTotal }))
            : null,
          results.map((result, index) => h('button', {
            key: `${result.no}:${result.offset}:${index}`,
            type: 'button',
            'data-readkit-result': '',
            'data-chapter': result.no,
            onClick: () => onOpenChapter(result.no, {
              no: result.no,
              offset: result.offset,
              length: result.length,
            }),
            className: 'rk-result',
          },
            h('div', { className: 'rk-result-head' },
              h('span', { className: 'rk-result-title' }, `${result.no} · ${result.title ?? ''}`),
              h('span', { className: 'rk-bar-meta' },
                fill(t('search.line'), { line: result.line ?? 0 })),
            ),
            h('div', { className: 'rk-result-context' },
              String(result.before ?? ''),
              h('mark', null, String(result.match ?? '')),
              String(result.after ?? ''),
            ),
          )),
        )
      }
    }
  }

  return h('div', { className: 'rk-view', 'data-readkit-bookview': '' },
    h('div', { className: 'rk-bar' },
      h(BackButton, {
        label: t('shelf.back'),
        title: t('shelf.backTitle'),
        onClick: onBack,
        'data-readkit-back': '',
      }),
      h('div', { className: 'rk-bar-context' },
        h('span', { className: 'rk-bar-title', title: String(book?.title ?? bookId) },
          String(book?.title ?? bookId)),
        toc.length > 0
          ? h('span', { className: 'rk-bar-meta' }, fill(t('reading.count'), { read: doneCount, total: toc.length }))
          : null,
      ),
      appearanceMenu || null,
      h('button', {
        type: 'button',
        className: 'rk-btn rk-btn-danger-ghost',
        'data-readkit-remove-book': bookId,
        disabled: removing,
        'aria-busy': removing ? true : undefined,
        title: t('book.removeTitle'),
        onClick: removeBook,
      }, removing ? t('book.removing') : t('book.remove')),
    ),
    h('div', { className: 'rk-scroll' },
      h('div', { className: 'rk-ui-page' },
        removeError
          ? h('div', { 'data-readkit-remove-error': '', className: 'rk-error', role: 'alert' }, removeError)
          : null,
        bookError && !book
          ? h('div', { className: 'rk-error', role: 'alert' },
              bookError,
              h('button', {
                type: 'button',
                className: 'rk-btn rk-btn-outline',
                onClick: () => setReloads(value => value + 1),
                style: { marginLeft: 8 },
              }, t('common.retry')))
          : null,
        book === null && !bookError
          ? h('div', { className: 'rk-note' }, t('shelf.loading'))
          : null,
        book !== null
          ? h('div', null,
              h('div', { className: 'rk-search-row' },
                h('div', { className: 'rk-search-wrap' },
                  h('span', { className: 'rk-search-icon' }, h(Icon, { name: 'search' })),
                  h('input', {
                    type: 'search',
                    value: query,
                    placeholder: t('search.placeholder'),
                    'aria-label': t('search.placeholder'),
                    'data-readkit-search': '',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
                    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      runSearch(query)
                    },
                    className: 'rk-input rk-search-input',
                  }),
                ),
                h('button', {
                  type: 'button',
                  'data-readkit-search-submit': '',
                  onClick: () => runSearch(query),
                  className: 'rk-btn rk-btn-outline',
                }, t('search.button')),
                h('button', {
                  type: 'button',
                  'data-readkit-search-clear': '',
                  onClick: () => {
                    setQuery('')
                    resetSearch()
                  },
                  className: 'rk-btn',
                }, t('search.clear')),
              ),
              searchNode,
              h('div', { 'data-readkit-bookmarks': '', className: 'rk-bookmarks' },
                h('div', { className: 'rk-section-head' },
                  h('span', { className: 'rk-section-title' }, t('bookmark.section')),
                  h('span', { className: 'rk-section-meta' }, String(bookmarks.length)),
                ),
                bookmarks.length === 0
                  ? h('div', { className: 'rk-note', style: { paddingTop: 4, paddingBottom: 8 } }, t('bookmark.empty'))
                  : bookmarks.map(bookmark => h('button', {
                      key: `${bookmark.no}:${bookmark.offset ?? 0}`,
                      type: 'button',
                      'data-readkit-bookmark': '',
                      'data-chapter': bookmark.no,
                      onClick: () => onOpenChapter(bookmark.no, {
                        no: bookmark.no,
                        offset: bookmark.offset,
                        length: 0,
                      }),
                      className: 'rk-row',
                    },
                      h(Icon, { name: 'bookmarkFilled' }),
                      h('span', { className: 'rk-row-main' },
                        h('span', { className: 'rk-row-title' }, `${bookmark.no} · ${bookmark.title ?? ''}`),
                        h('span', { className: 'rk-row-sub' }, String(bookmark.excerpt ?? '')),
                      ),
                    )),
              ),
              h('div', { className: 'rk-book-list', ref: listRef },
                toc.map(item => h('button', {
                  key: item.no,
                  type: 'button',
                  'data-readkit-open-chapter': item.no,
                  'data-chapter': item.no,
                  'aria-current': Number(item.no) === Number(lastNo) ? 'true' : undefined,
                  onClick: () => onOpenChapter(item.no, null),
                  className: `rk-row rk-chapter-row${Number(item.no) === Number(lastNo) ? ' rk-row-current' : ''}`,
                },
                  h('span', { className: `rk-chapter-mark${history.state.completed.has(item.no) ? ' rk-chapter-mark-read' : ''}` },
                    h(Icon, { name: history.state.completed.has(item.no) ? 'check' : 'square', size: 13 })),
                  h('span', { className: 'rk-row-no' }, String(item.no)),
                  h('span', { className: 'rk-row-main' },
                    h('span', { className: 'rk-row-title' }, String(item.title ?? '')),
                    h('span', { className: 'rk-row-sub rk-chapter-sub' },
                      item.pages
                        ? h('span', { 'data-readkit-chapter-pages': '' },
                            fill(t('chapter.pages'), { pages: item.pages }))
                        : null,
                      h('span', null, String(item.chars ?? '')),
                      item.done ? h('span', null, t('reading.hasNotes')) : null,
                    ),
                  ),
                  h('span', { className: 'rk-row-flags' },
                    illustratedNos.has(Number(item.no))
                      ? h('span', {
                          'data-readkit-illustrated-mark': '',
                          title: t('illustrated.mark'),
                          'aria-label': t('illustrated.mark'),
                          role: 'img',
                          style: { display: 'inline-flex' },
                        }, h(Icon, { name: 'image', size: 13 }))
                      : null,
                    bookmarkNos.has(Number(item.no))
                      ? h('span', {
                          title: t('bookmark.section'),
                          'aria-label': t('bookmark.section'),
                          role: 'img',
                          style: { display: 'inline-flex' },
                        }, h(Icon, { name: 'bookmarkFilled', size: 12 }))
                      : null,
                  ),
                )),
              ),
            )
          : null,
      ),
    ),
  )
}
