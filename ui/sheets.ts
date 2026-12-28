type RetellLabel = { [K in LabelKey]: K extends `retell.${infer Name}` ? Name : never }[LabelKey]
type RetellVersion = { saved: number, text: string }
type Feedback = { paragraph: number, quote: string, comment: string }
type CheckResult = { partial: boolean, feedback: Feedback[] }

function isVersion(value: unknown): value is RetellVersion {
  return panelRecord(value) && typeof value.text === 'string' && typeof value.saved === 'number'
}

function isFeedback(value: unknown): value is Feedback {
  return panelRecord(value) && typeof value.paragraph === 'number'
    && typeof value.quote === 'string' && typeof value.comment === 'string'
}

function RetellSheet({ t, id, no, data, history, onClose }: {
  t: Translate, id: string, no: number, data: { title: string, sourceHash: string, blocks: string[] }
  history: { retellDrafts?: Map<string, string> }, onClose(): void
}) {
  const key = no + '/' + data.sourceHash
  const drafts = history.retellDrafts ??= new Map<string, string>()
  const [text, setText] = useState(drafts.get(key) ?? '')
  const [versions, setVersions] = useState<RetellVersion[] | null>(null)
  const [busy, setBusy] = useState('list')
  const [error, setError] = useState<'' | 'conflict' | 'failed' | 'invalid' | 'unavailable'>('')
  const [review, setReview] = useState<(CheckResult & { text: string }) | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = versions?.at(-1)?.text ?? ''
  const changed = text.trim() !== latest
  const label = (name: RetellLabel) => t(`retell.${name}`)

  async function request(action: 'save' | 'check' | 'list', signal?: AbortSignal) {
    setBusy(action)
    if (action === 'check') setReview(null)
    setError('')
    try {
      const response = await fetch('/readkit/api/retell', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id, no, sourceHash: data.sourceHash,
          base: versions?.length, text: action === 'list' ? undefined : text, language: label('lang') }),
      })
      if (!response.ok) throw response.status
      const result: unknown = await response.json()
      if (signal?.aborted) return
      if (!panelRecord(result) || !result.ok) throw 500
      if (action === 'check') {
        const { feedback, partial } = result
        if (!Array.isArray(feedback) || !feedback.every(isFeedback) || typeof partial !== 'boolean') throw 502
        setReview({ feedback, partial, text })
      } else {
        if (!Array.isArray(result.versions) || !result.versions.every(isVersion)) throw 500
        setVersions(result.versions)
        if (action === 'save' && drafts.get(key) === text) drafts.delete(key)
        setText(drafts.get(key) ?? result.versions.at(-1)?.text ?? '')
      }
    } catch (status) {
      if (!signal?.aborted) setError(status === 409 ? 'conflict'
        : action !== 'check' ? 'failed' : status === 502 ? 'invalid' : 'unavailable')
    } finally {
      if (!signal?.aborted) setBusy('')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void request('list', controller.signal)
    return () => controller.abort()
  }, [])
  useEffect(() => { if (!busy) field.current?.focus() }, [busy])

  return h('div', { className: 'rk-ask-overlay', role: 'dialog', 'aria-modal': true,
    'aria-label': label('title'), 'data-readkit-retell-sheet': '' },
    h('div', { className: 'rk-ask-sheet', onKeyDown: trapTab },
      h('div', { className: 'rk-ask-head' },
        h('strong', { className: 'rk-ask-heading rk-ask-title' }, label('title'), ' · ', data.title),
        h('button', { className: 'rk-btn', onClick: onClose, autoFocus: true,
          'data-readkit-retell-close': '' }, t('ask.close'))),
      h('div', { className: 'rk-retell' },
        h('label', null, label('prompt'),
          h('textarea', { className: 'rk-textarea', rows: 5, ref: field, value: text,
            maxLength: 4000, readOnly: Boolean(busy),
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
              const value = e.target.value
              setText(value)
              if (value === latest) drafts.delete(key)
              else drafts.set(key, value)
            } })),
        h('div', { className: 'rk-retell-actions' },
          h('button', { className: 'rk-btn rk-btn-primary', 'data-readkit-retell-save': '',
            disabled: !!busy || !versions || !changed || !text.trim(),
            onClick: () => request('save') }, label('save')),
          h('button', { className: 'rk-btn rk-btn-accent', 'data-readkit-retell-check': '',
            disabled: !!busy || !versions || !text.trim(), onClick: () => request('check') },
            label(busy === 'check' ? 'checking' : 'check')),
          h('small', { role: 'status' }, busy === 'list' ? label('loading')
            : changed ? label('draft') : latest ? label('saved') : '')),
        h('small', null, label('hint')),
        error && h('p', { role: 'alert' }, label(error)),
        review && h('div', { 'aria-live': 'polite' },
          review.partial && h('p', null, label('partial')),
          review.text !== text && h('strong', null, label('stale')),
          review.feedback.map(({ paragraph, quote, comment }, i) =>
            h('section', { key: i },
              h('p', null, comment),
              h('blockquote', null, quote),
              h('details', null, h('summary', null, label('source'), ' ', paragraph),
                h('p', null, data.blocks[paragraph - 1]))))),
        versions && versions.length > 0 && h('section', null, h('strong', null, label('history')),
          versions.slice().reverse().map((v, i) => h('details', { key: versions.length - i },
            h('summary', null, 'v', versions.length - i, ' · ', new Date(v.saved).toLocaleString()),
            h('p', null, v.text)))))))
}

function AskSheet({
  t, messages, input, streaming, status, error, selectionHint,
  inputRef, listRef, onInput, onSend, onStop, onRetry, onClear, onClose,
}: {
  t: Translate, messages: Message[], input: string, streaming: boolean, status: string
  error: string, selectionHint: boolean, inputRef: React.Ref<HTMLTextAreaElement>, listRef: React.Ref<HTMLDivElement>
  onInput(value: string): void, onSend(): void, onStop(): void, onRetry(): void, onClear(): void, onClose(): void
}) {
  const hasConversation = Array.isArray(messages) && messages.length > 0
  return h('div', {
    className: 'rk-ask-overlay',
    'data-readkit-ask-popup': '',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': t('ask.title'),
    onClick: (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) onClose()
    },
  },
    h('div', { className: 'rk-ask-sheet', onKeyDown: trapTab },
      h('div', { className: 'rk-ask-head' },
        h('div', { className: 'rk-ask-heading' },
          h('strong', { className: 'rk-ask-title' }, t('ask.title')),
          selectionHint ? h('span', { className: 'rk-ask-scope' }, t('ask.selectionHint')) : null),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-iconbtn',
          'data-readkit-ask-close': '',
          title: t('ask.close'),
          'aria-label': t('ask.close'),
          onClick: onClose,
        }, h(Icon, { name: 'close' })),
      ),
      h('div', { className: 'rk-ask-messages', 'data-readkit-ask-messages': '', ref: listRef },
        hasConversation
          ? null
          : h('div', { className: 'rk-ask-empty' }, t('ask.empty')),
        (Array.isArray(messages) ? messages : []).map((message, index) => {
          const role = message && message.role === 'assistant' ? 'assistant' : 'user'
          const text = String(message && message.content != null ? message.content : '')
          return h('div', {
            key: index,
            className: `rk-ask-msg rk-ask-msg-${role}`,
            'data-readkit-ask-message': '',
            'data-readkit-ask-role': role,
          },
            h('div', { className: 'rk-ask-role' }, role === 'assistant' ? t('ask.roleAssistant') : t('ask.roleUser')),
            h('div', { className: role === 'assistant' ? 'rk-ask-text rk-ask-md' : 'rk-ask-text' },
              role === 'assistant'
                ? (text
                  ? renderAskMarkdown(text)
                  : (streaming ? t('ask.thinking') : ''))
                : text),
          )
        }),
      ),
      status === 'stopped' && !streaming
        ? h('div', { className: 'rk-ask-note', 'data-readkit-ask-status': '' }, t('ask.stopped'))
        : null,
      error
        ? h('div', { className: 'rk-ask-error', 'data-readkit-ask-error': '', role: 'alert' }, error)
        : null,
      h('div', { className: 'rk-ask-compose' },
        h('textarea', {
          className: 'rk-textarea rk-ask-input',
          'data-readkit-ask-input': '',
          ref: inputRef,
          rows: 2,
          value: input,
          placeholder: t('ask.placeholder'),
          'aria-label': t('ask.placeholder'),
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onInput(event.target.value),
          onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.key !== 'Enter' || event.shiftKey) return
            if (event.nativeEvent && event.nativeEvent.isComposing) return
            event.preventDefault()
            onSend()
          },
        }),
        h('div', { className: 'rk-ask-buttons' },
          h('button', {
            type: 'button',
            className: 'rk-btn',
            'data-readkit-ask-clear': '',
            onClick: onClear,
          }, t('ask.clear')),
          h('button', {
            type: 'button',
            className: 'rk-btn rk-btn-outline',
            'data-readkit-ask-stop': '',
            disabled: !streaming,
            title: t('ask.stop'),
            onClick: onStop,
          }, t('ask.stop')),
          (error || status === 'stopped') && !streaming
            ? h('button', {
                type: 'button',
                className: 'rk-btn rk-btn-outline',
                'data-readkit-ask-retry': '',
                onClick: onRetry,
              }, t('ask.retry'))
            : null,
          h('button', {
            type: 'button',
            className: 'rk-btn rk-btn-primary',
            'data-readkit-ask-send': '',
            disabled: streaming || !String(input || '').trim(),
            onClick: onSend,
          }, t('ask.send')),
        ),
      ),
    ),
  )
}

/** 生词本视图：只在打开时读取 /readkit/api/learning?action=vocab。 */
