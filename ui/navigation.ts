type BookFrame = { bookId: string, history: PanelHistory, historyKey: string }
type PanelFrame =
  | { view: 'shelf' | 'wordbook' | 'review' }
  | (BookFrame & { view: 'book' })
  | (BookFrame & { view: 'reader', no: number, jump: ChapterJump | null })
  | { view: 'illustration', bookId: string, no: number, edition: PanelEdition }

function useNavigation() {
  const [frames, setFrames] = useState<PanelFrame[]>(() => [{ view: 'shelf' }])
  const current = frames[frames.length - 1]
  const histories = useRef(new ReadingHistories())
  function pushFrame(frame: PanelFrame) {
    setFrames(previous => [...previous, frame])
  }

  function goBack() {
    setFrames(previous => (previous.length > 1 ? previous.slice(0, -1) : previous))
  }

  function openBook(book: RecentBook, no?: number) {
    const frame: BookFrame & { view: 'book' } = { view: 'book', bookId: book.id, history: book.history, historyKey: book.readingKey || book.id }
    setFrames(previous => no
      ? [...previous, frame, { ...frame, view: 'reader', no, jump: null }]
      : [...previous, frame])
  }

  function openChapter(no: number, jump: ChapterJump | null) {
    if (current.view !== 'book') return
    pushFrame({ ...current, view: 'reader', no, jump })
  }

  function switchChapter(no: number) {
    if (!current || current.view !== 'reader') return
    setFrames(previous => {
      const next = previous.slice()
      const top = next[next.length - 1]
      if (!top || top.view !== 'reader') return previous
      next[next.length - 1] = { ...top, no, jump: null }
      return next
    })
  }

  function openIllustration(edition: PanelEdition) {
    if (!current || current.view !== 'reader') return
    pushFrame({
      view: 'illustration',
      bookId: current.bookId,
      no: current.no,
      edition,
    })
  }

  // A completed job may belong to a chapter the reader has since left.
  function showCompletedEdition(bookId: string, no: number, edition: PanelEdition) {
    setFrames(previous => {
      const top = previous[previous.length - 1]
      if (top.view !== 'reader' || top.bookId !== bookId || top.no !== no) return previous
      return [...previous, { view: 'illustration', bookId, no, edition }]
    })
  }

  return { current, histories, goBack, pushFrame, openBook, openChapter, switchChapter,
    openIllustration, showCompletedEdition }
}
