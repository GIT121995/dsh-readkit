type Lookup = { word: string } & (
  | { status: 'loading', entry?: undefined }
  | { status: 'error', entry: null, error: string }
  | { status: 'ready', seq: number, sentence: string, entry: ReturnType<typeof normalizeLookupEntry>, saved: boolean, saving: boolean, saveError: string }
)

function useReaderLookup(t: Translate, id: string, no: number, bookTitle: string, title: string,
  aliveRef: React.RefObject<boolean>, noRef: React.RefObject<number>) {
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const lookupController = useRef<AbortController | null>(null)
  const lookupToken = useRef(0)
  const selectionStamp = useRef({ word: '', at: 0, source: '' })

  function invalidateLookup() {
    lookupToken.current++
    lookupController.current?.abort()
  }

  function resetLookup() {
    selectionStamp.current = { word: '', at: 0, source: '' }
    closeLookup()
  }

  function closeLookup() {
    invalidateLookup()
    setLookup(null)
  }

  async function triggerLookup(rawWord: string, options: { force?: boolean, sentence?: string, gloss?: string }) {
    const word = options.force ? rawWord.trim().slice(0, 80) : cleanWordSelection(rawWord)
    if (!word) return
    const sentence = options.sentence?.replace(/\s+/g, ' ').trim().slice(0, 1000) ?? ''
    const gloss = options.gloss?.trim().slice(0, 500) ?? ''
    lookupController.current?.abort()
    const controller = new AbortController()
    lookupController.current = controller
    const token = ++lookupToken.current
    const active = () => aliveRef.current && noRef.current === no && lookupToken.current === token
    setLookup({ status: 'loading', word })
    try {
      const body: { word: string, sentence?: string, gloss?: string } = { word }
      if (sentence) body.sentence = sentence
      if (gloss) body.gloss = gloss
      const response = await fetch(learningUrl('lookup'), {
        signal: controller.signal,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const value: unknown = await response.json().catch(() => null)
      if (!active()) return
      if (!response.ok) throw new Error(learningErrorText(t, value, 'lookup.failed'))
      setLookup({
        status: 'ready',
        word,
        seq: token,
        sentence,
        entry: normalizeLookupEntry(panelRecord(value) ? value.entry : null, word),
        saved: Boolean(panelRecord(value) && value.saved),
        saving: false,
        saveError: '',
      })
    } catch (error) {
      if (!active()) return
      setLookup({
        status: 'error',
        word,
        entry: null,
        error: readableError(t, error, 'lookup.failed'),
      })
    }
  }

  async function saveLookup() {
    const current = lookup
    if (!current || current.status !== 'ready' || current.saved || current.saving) return
    const seq = current.seq
    setLookup(previous => (
      previous?.status === 'ready' && previous.seq === seq
        ? { ...previous, saving: true, saveError: '' }
        : previous
    ))
    const entry = current.entry
    const body = {
      en: entry.word,
      zh: entry.meaning_zh,
      phonetic: entry.phonetic,
      pos: entry.pos,
      sentence: current.sentence,
      example_en: entry.example_en,
      example_zh: entry.example_zh,
      mnemonic: entry.mnemonic,
      source: {
        bookId: id,
        bookTitle,
        chapterNo: no,
        chapterTitle: title,
      },
    }
    try {
      const response = await fetch(learningUrl('vocab'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const value: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(learningErrorText(t, value, 'lookup.saveFailed'))
      setLookup(previous => (
        previous?.status === 'ready' && previous.seq === seq
          ? { ...previous, saved: true, saving: false, saveError: '' }
          : previous
      ))
    } catch (error) {
      setLookup(previous => (
        previous?.status === 'ready' && previous.seq === seq
          ? { ...previous, saving: false, saveError: readableError(t, error, 'lookup.saveFailed') }
          : previous
      ))
    }
  }

  // 双击或拖选英文词/短语触发查词；没有选择或不是英文时不发请求。
  function handleTextSelection(event: React.MouseEvent<HTMLElement>, source: 'mouseup' | 'dblclick') {
    const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
      ? window.getSelection()
      : null
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
    const container = event.currentTarget
    if (!container || !container.contains(selection.anchorNode) || !container.contains(selection.focusNode)) return
    const word = cleanWordSelection(selection.toString())
    if (!word) return
    const now = Date.now()
    const stamp = selectionStamp.current
    // 双击的第二次 mouseup 会先触发查词，紧随其后的 dblclick 不再重复请求；
    // 用户主动再次双击同一个词（没有新的 mouseup 时）仍然会查词。
    if (stamp.word === word && source === 'dblclick' && stamp.source === 'mouseup' && now - stamp.at < 500) return
    if (stamp.word === word && source === 'mouseup' && stamp.source === 'mouseup' && now - stamp.at < 200) return
    selectionStamp.current = { word, at: now, source }
    triggerLookup(word, { sentence: sentenceForSelection(selection, container) })
  }
  const lookupNode = lookup
    ? h('div', {
        'data-readkit-lookup': '',
        role: 'dialog',
        'aria-label': t('lookup.title'),
        className: 'rk-lookup',
      },
        h('div', { className: 'rk-lookup-head' },
          h('strong', { 'data-readkit-lookup-word': '', className: 'rk-lookup-word' },
            lookup.entry?.word || lookup.word),
          h('button', {
            type: 'button',
            'data-readkit-lookup-close': '',
            title: t('lookup.close'),
            'aria-label': t('lookup.close'),
            onClick: closeLookup,
            className: 'rk-lookup-close',
          }, h(Icon, { name: 'close' })),
        ),
        lookup.status === 'ready'
          ? h('div', null,
              h('div', { className: 'rk-lookup-row' },
                h('span', { 'data-readkit-lookup-phonetic': '' }, lookup.entry.phonetic),
                h('span', { 'data-readkit-lookup-pos': '' }, lookup.entry.pos),
              ),
              h('div', { 'data-readkit-lookup-meaning': '', className: 'rk-lookup-meaning' },
                lookup.entry.meaning_zh),
              h('div', { className: 'rk-lookup-label' }, t('lookup.example')),
              h('div', { 'data-readkit-lookup-example': '', className: 'rk-lookup-example' },
                lookup.entry.example_en),
              h('div', { 'data-readkit-lookup-example-zh': '', className: 'rk-lookup-example-zh' },
                lookup.entry.example_zh),
              lookup.entry.mnemonic
                ? h('div', { className: 'rk-lookup-label' }, t('lookup.mnemonic'))
                : null,
              lookup.entry.mnemonic
                ? h('div', { 'data-readkit-lookup-mnemonic': '', className: 'rk-lookup-mnemonic' },
                    lookup.entry.mnemonic)
                : null,
              lookup.saveError
                ? h('div', { 'data-readkit-lookup-error': '', role: 'alert', className: 'rk-error' },
                    lookup.saveError)
                : null,
              h('div', { className: 'rk-lookup-actions' },
                h('button', {
                  type: 'button',
                  'data-readkit-lookup-speak': '',
                  onClick: () => { speakWord(lookup.entry.word) },
                  className: 'rk-btn rk-btn-outline',
                }, h(Icon, { name: 'speak' }), t('lookup.speak')),
                h('button', {
                  type: 'button',
                  'data-readkit-lookup-save': '',
                  disabled: Boolean(lookup.saved) || Boolean(lookup.saving),
                  'aria-busy': lookup.saving ? true : undefined,
                  onClick: saveLookup,
                  className: 'rk-btn rk-btn-accent rk-btn-outline',
                }, lookup.saved
                  ? t('lookup.saved')
                  : lookup.saving
                    ? t('lookup.saving')
                    : t('lookup.save')),
              ),
            )
          : null,
        lookup.status === 'loading'
          ? h('div', { 'data-readkit-lookup-loading': '', role: 'status', className: 'rk-lookup-loading' },
              t('lookup.loading'))
          : null,
        lookup.status === 'error'
          ? h('div', { 'data-readkit-lookup-error': '', role: 'alert', className: 'rk-error' },
              lookup.error || t('lookup.failed'))
          : null,
      )
    : null

  return { lookupNode, lookup, triggerLookup, handleTextSelection, closeLookup, resetLookup, invalidateLookup }
}
