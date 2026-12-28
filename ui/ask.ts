// One chapter owns the selection, stream, transcript and focus targets.
// The parent invalidates the stream on chapter changes and unmount.
function useChapterAsk(t: Translate, id: string, no: number, chapterReady: boolean,
  closeLookup: () => void, aliveRef: React.RefObject<boolean>, scrollerRef: React.RefObject<HTMLElement>) {
  const [askOpen, setAskOpen] = useState(false)
  const [askMessages, setAskMessages] = useState<Message[]>([])
  const [askInput, setAskInput] = useState('')
  const [askStreaming, setAskStreaming] = useState(false)
  const [askStatus, setAskStatus] = useState('idle')
  const [askError, setAskError] = useState('')
  const [askSelection, setAskSelection] = useState('')
  const askToken = useRef(0)
  const askControllerRef = useRef<AbortController | null>(null)
  const lastSelectionRef = useRef('')
  const askInputRef = useRef<HTMLTextAreaElement>(null)
  const askListRef = useRef<HTMLDivElement>(null)
  const askButtonRef = useRef<HTMLButtonElement>(null)

  function abortAskController() {
    const controller = askControllerRef.current
    askControllerRef.current = null
    if (controller) {
      try { controller.abort() } catch { /* ignore */ }
    }
  }

  function captureSelectionText() {
    let value = ''
    try {
      const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
        ? window.getSelection()
        : null
      const scroller = scrollerRef.current
      if (selection && !selection.isCollapsed && selection.rangeCount > 0 && scroller
        && scroller.contains(selection.anchorNode) && scroller.contains(selection.focusNode)) {
        value = String(selection.toString() || '').replace(/\s+/g, ' ').trim()
      }
    } catch { /* ignore */ }
    if (!value) value = lastSelectionRef.current || ''
    lastSelectionRef.current = ''
    return value ? value.slice(0, 4000) : ''
  }

  async function sendAsk(base: Message[], selectionText: string) {
    if (base.length === 0) return
    abortAskController()
    const token = ++askToken.current
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    askControllerRef.current = controller
    setAskError('')
    setAskStreaming(true)
    setAskStatus('streaming')
    setAskMessages([...base, { role: 'assistant', content: '' }])
    const requestMessages = trimAskHistory(base)
    const selection = typeof selectionText === 'string' ? selectionText.trim() : ''
    const body = {
      id,
      no,
      messages: requestMessages,
      scope: selection ? 'selection' : 'chapter',
      ...(selection ? { selection } : {}),
    }
    let answer = ''
    let streamError = ''
    const updateAssistant = (value: string) => {
      if (!aliveRef.current || askToken.current !== token) return
      setAskMessages(previous => {
        const next = previous.slice()
        for (let index = next.length - 1; index >= 0; index -= 1) {
          if (next[index] && next[index].role === 'assistant') {
            next[index] = { ...next[index], content: value }
            return next
          }
        }
        next.push({ role: 'assistant', content: value })
        return next
      })
    }
    const handleEvent = (eventValue: unknown) => {
      if (!panelRecord(eventValue)) return
      if (eventValue.type === 'delta' && typeof eventValue.text === 'string') {
        answer += eventValue.text
        updateAssistant(answer)
        return
      }
      if (eventValue.type === 'done') {
        if (typeof eventValue.text === 'string' && eventValue.text.length > 0) answer = eventValue.text
        updateAssistant(answer)
        return
      }
      if (eventValue.type === 'error') {
        streamError = typeof eventValue.error === 'string' && eventValue.error.trim()
          ? eventValue.error.trim()
          : t('ask.failed')
      }
    }
    const consumeBlock = (block: string) => {
      const lines = String(block ?? '').split(/\r?\n/)
      const dataLines = []
      for (const line of lines) {
        if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
      }
      if (dataLines.length === 0) return
      const joined = dataLines.join('\n').trim()
      if (!joined) return
      try {
        handleEvent(JSON.parse(joined))
        return
      } catch { /* 可能是逐行 JSON */ }
      for (const line of dataLines) {
        const part = line.trim()
        if (!part) continue
        try { handleEvent(JSON.parse(part)) } catch { /* 忽略非 JSON 行 */ }
      }
    }
    try {
      const response = await fetch(`${STUDIO_BASE}?action=ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (!aliveRef.current || askToken.current !== token) return
      if (!response.ok) {
        const value: unknown = await response.json().catch(() => null)
        const message = panelRecord(value) && typeof value.error === 'string' && value.error.trim()
          ? value.error.trim()
          : t('ask.failed')
        throw new Error(message)
      }
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader()
        const DecoderCtor = typeof TextDecoder === 'function' ? TextDecoder : null
        const decoder = DecoderCtor ? new DecoderCtor() : null
        let buffer = ''
        const pump = (chunkText: string) => {
          if (!chunkText) return
          buffer += chunkText
          const parts = buffer.split(/\r?\n\r?\n/)
          buffer = parts.pop() || ''
          for (const part of parts) consumeBlock(part)
        }
        while (true) {
          const chunk = await reader.read()
          if (!chunk || chunk.done) break
          if (!aliveRef.current || askToken.current !== token) return
          if (decoder) pump(decoder.decode(chunk.value, { stream: true }))
          else pump(typeof chunk.value === 'string' ? chunk.value : '')
          if (streamError) {
            try { await reader.cancel() } catch { /* ignore */ }
            break
          }
        }
        if (decoder) {
          try { pump(decoder.decode()) } catch { /* ignore */ }
        }
        if (buffer.trim()) consumeBlock(buffer)
      } else {
        const raw = await response.text()
        if (!aliveRef.current || askToken.current !== token) return
        const trimmedRaw = String(raw || '').trim()
        let parsed: unknown = null
        if (trimmedRaw.startsWith('{')) {
          try { parsed = JSON.parse(trimmedRaw) } catch { parsed = null }
        }
        if (panelRecord(parsed)) {
          if (typeof parsed.error === 'string' && parsed.error.trim()) throw new Error(parsed.error.trim())
          if (typeof parsed.text === 'string') answer = parsed.text
          else if (typeof parsed.result === 'string') answer = parsed.result
          updateAssistant(answer)
        } else {
          for (const part of String(raw || '').split(/\r?\n\r?\n/)) consumeBlock(part)
        }
      }
      if (!aliveRef.current || askToken.current !== token) return
      if (streamError) {
        setAskError(streamError)
        setAskStatus('error')
        setAskStreaming(false)
        return
      }
      setAskStreaming(false)
      setAskStatus('done')
    } catch (error) {
      if (!aliveRef.current || askToken.current !== token) return
      if ((controller && controller.signal.aborted) || (error instanceof Error && error.name === 'AbortError')) {
        setAskStreaming(false)
        setAskStatus('stopped')
        return
      }
      setAskError(readableError(t, error, 'ask.failed'))
      setAskStatus('error')
      setAskStreaming(false)
    }
  }

  function openAsk() {
    if (!chapterReady) return
    closeLookup()
    const selection = captureSelectionText()
    setAskError('')
    setAskOpen(true)
    setAskSelection(selection)
    if (askMessages.length === 0 && !askStreaming) {
      const first: Message[] = [{ role: 'user', content: t('ask.first') }]
      setAskInput('')
      sendAsk(first, selection)
    }
  }

  function submitAsk() {
    if (askStreaming) return
    const textValue = String(askInput || '').trim()
    if (!textValue || !chapterReady) return
    const history = askMessages.filter(message => message.role === 'user' || message.content)
    history.push({ role: 'user', content: textValue })
    setAskInput('')
    sendAsk(history, askSelection)
  }

  function retryAsk() {
    if (askStreaming) return
    const history = askMessages.filter(message => message.role === 'user' || message.content)
    while (history.length > 0 && history[history.length - 1].role === 'assistant') history.pop()
    if (history.length === 0 || history[history.length - 1].role !== 'user') return
    sendAsk(history, askSelection)
  }

  function stopAsk() {
    if (!askStreaming) return
    invalidateAsk()
    setAskStreaming(false)
    setAskStatus('stopped')
  }

  function closeAsk() {
    invalidateAsk()
    setAskStreaming(false)
    setAskStatus(previous => (previous === 'streaming' ? 'stopped' : previous))
    setAskOpen(false)
    nextFrame(() => {
      if (!aliveRef.current) return
      const button = askButtonRef.current
      if (button && typeof button.focus === 'function') {
        try { button.focus({ preventScroll: true }) } catch { /* ignore */ }
      }
    })
  }

  function clearAsk() {
    invalidateAsk()
    setAskStreaming(false)
    setAskStatus('idle')
    setAskError('')
    setAskMessages([])
    setAskInput('')
    nextFrame(() => {
      if (!aliveRef.current) return
      const input = askInputRef.current
      if (input && typeof input.focus === 'function') {
        try { input.focus() } catch { /* ignore */ }
      }
    })
  }

  function invalidateAsk() {
    askToken.current += 1
    abortAskController()
  }

  function resetAsk() {
    invalidateAsk()
    setAskStreaming(false)
    setAskOpen(false)
    setAskMessages([])
    setAskInput('')
    setAskError('')
    setAskStatus('idle')
    setAskSelection('')
    lastSelectionRef.current = ''
  }

  // 记录阅读区选段，供「问问 AI」带入当前选段（点击按钮会清掉浏览器选区）。
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onSelectionChange = () => {
      try {
        const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
          ? window.getSelection()
          : null
        const scroller = scrollerRef.current
        if (!selection || !scroller) return
        if (selection.rangeCount === 0 || selection.isCollapsed) {
          if (selection.anchorNode && scroller.contains(selection.anchorNode)) lastSelectionRef.current = ''
          return
        }
        if (scroller.contains(selection.anchorNode) && scroller.contains(selection.focusNode)) {
          const value = String(selection.toString() || '').replace(/\s+/g, ' ').trim()
          if (value) lastSelectionRef.current = value.slice(0, 4000)
        }
      } catch { /* ignore */ }
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [])

  useEffect(() => {
    if (!askOpen) return
    nextFrame(() => {
      if (!aliveRef.current) return
      const input = askInputRef.current
      if (input && typeof input.focus === 'function') {
        try { input.focus() } catch { /* ignore */ }
      }
    })
  }, [askOpen])

  useEffect(() => {
    if (!askOpen) return
    const el = askListRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [askOpen, askMessages, askStreaming])

  const askSheetNode = askOpen
    ? h(AskSheet, {
        t,
        messages: askMessages,
        input: askInput,
        streaming: askStreaming,
        status: askStatus,
        error: askError,
        selectionHint: Boolean(askSelection),
        inputRef: askInputRef,
        listRef: askListRef,
        onInput: setAskInput,
        onSend: submitAsk,
        onStop: stopAsk,
        onRetry: retryAsk,
        onClear: clearAsk,
        onClose: closeAsk,
      })
    : null

  return { askOpen, askButtonRef, openAsk, closeAsk, askSheetNode, invalidateAsk, resetAsk }
}
