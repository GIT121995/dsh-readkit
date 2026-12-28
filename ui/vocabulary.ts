function cardsOf(value: unknown): Card[] {
  if (!Array.isArray(value)) return []
  return value.filter((item: unknown): item is Card => panelRecord(item) && typeof item.en === 'string')
}

function validStats(value: unknown): value is VocabStats {
  return panelRecord(value) && typeof value.total === 'number'
    && typeof value.due === 'number' && typeof value.fresh === 'number'
}

async function learningReply(response: Response) {
  const value: unknown = await response.json().catch(() => null)
  return panelRecord(value) ? value : null
}

function WordbookView({ t, onBack }: { t: Translate, onBack(): void }) {
  const [items, setItems] = useState<Card[] | null>(null)
  const [stats, setStats] = useState<VocabStats | null>(null)
  const [error, setError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState('')
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    let live = true
    setError('')
    setDeleteError('')
    setItems(null)
    setStats(null)
    fetch(learningUrl('vocab'))
      .then(async response => {
        const data = await learningReply(response)
        if (!response.ok) throw new Error(learningErrorText(t, data, 'wordbook.error'))
        if (!live) return
        const list = cardsOf(data?.items)
        setItems(list)
        setStats(validStats(data?.stats) ? data.stats : recomputeVocabStats(null, list))
      })
      .catch((errorValue: unknown) => {
        if (!live) return
        setItems([])
        setError(readableError(t, errorValue, 'wordbook.error'))
      })
    return () => { live = false }
  }, [reloads])

  async function removeWord(item: Card) {
    if (!item || !item.id || deleting) return
    const id = String(item.id)
    setDeleteError('')
    setDeleting(id)
    try {
      const response = await fetch(learningUrl('vocab', { id }), { method: 'DELETE' })
      const data = await learningReply(response)
      if (!response.ok || !data?.ok) {
        throw new Error(learningErrorText(t, data, 'wordbook.deleteFailed'))
      }
      const next = (items ?? []).filter(card => String(card?.id ?? '') !== id)
      setItems(next)
      setStats(previous => recomputeVocabStats(previous, next))
    } catch (errorValue) {
      setDeleteError(readableError(t, errorValue, 'wordbook.deleteFailed'))
    } finally {
      setDeleting('')
    }
  }

  const total = stats && typeof stats.total === 'number' ? stats.total : (items ? items.length : 0)
  const statsText = stats
    ? fill(t('wordbook.stats'), {
        total,
        due: stats.due ?? 0,
        fresh: stats.fresh ?? 0,
      })
    : ''

  return h('div', { className: 'rk-view', 'data-readkit-wordbook': '' },
    h('div', { className: 'rk-bar' },
      h(BackButton, {
        label: t('learning.close'),
        title: t('learning.closeTitle'),
        onClick: onBack,
        'data-readkit-back': '',
        'data-readkit-learning-close': '',
      }),
      h('span', { className: 'rk-bar-title' }, t('wordbook.title')),
      statsText ? h('span', { className: 'rk-bar-meta' }, statsText) : null,
    ),
    h('div', { className: 'rk-scroll' },
      h('div', { className: 'rk-ui-page' },
        h('div', { className: 'rk-review-actions' },
          h('a', {
            'data-readkit-export-anki': '',
            href: learningUrl('export', { format: 'anki' }),
            download: 'readkit-anki.txt',
            className: 'rk-btn rk-btn-outline',
          }, t('wordbook.exportAnki')),
          h('a', {
            'data-readkit-export-csv': '',
            href: learningUrl('export', { format: 'csv' }),
            download: 'readkit-wordbook.csv',
            className: 'rk-btn rk-btn-outline',
          }, t('wordbook.exportCsv')),
        ),
        statsText ? h('div', { className: 'rk-status' }, statsText) : null,
        error
          ? h('div', { 'data-readkit-wordbook-error': '', role: 'alert', className: 'rk-error' },
              error,
              h('button', {
                type: 'button',
                'data-readkit-wordbook-retry': '',
                onClick: () => setReloads(value => value + 1),
                className: 'rk-btn rk-btn-outline',
                style: { marginLeft: 8 },
              }, t('wordbook.retry')))
          : null,
        deleteError
          ? h('div', { 'data-readkit-wordbook-error': '', role: 'alert', className: 'rk-error' }, deleteError)
          : null,
        items === null && !error
          ? h('div', { className: 'rk-note' }, t('wordbook.loading'))
          : null,
        items !== null && items.length === 0 && !error
          ? h('div', { 'data-readkit-wordbook-empty': '', className: 'rk-empty' }, t('wordbook.empty'))
          : null,
        items && items.length > 0
          ? items.map(item => {
              const itemId = String(item?.id ?? '')
              const busy = deleting === itemId
              return h('div', {
                key: itemId,
                'data-readkit-word-item': '',
                'data-word-id': itemId,
                className: 'rk-word-item',
              },
                h('div', { className: 'rk-word-head' },
                  h('strong', { className: 'rk-word-en' }, String(item?.en ?? '')),
                  item?.phonetic ? h('span', { className: 'rk-bar-meta' }, String(item.phonetic)) : null,
                  item?.pos ? h('span', { className: 'rk-bar-meta' }, String(item.pos)) : null,
                ),
                h('div', { className: 'rk-word-zh' }, String(item?.zh ?? '')),
                item?.example_en
                  ? h('div', { className: 'rk-word-example' },
                      String(item.example_en),
                      item.example_zh ? ` ${String(item.example_zh)}` : '')
                  : null,
                item?.sentence && !item?.example_en
                  ? h('div', { className: 'rk-word-example' }, String(item.sentence))
                  : null,
                h('div', { className: 'rk-review-actions' },
                  h('button', {
                    type: 'button',
                    'data-readkit-word-delete': '',
                    disabled: busy,
                    'aria-busy': busy ? true : undefined,
                    onClick: () => removeWord(item),
                    className: 'rk-btn rk-btn-outline',
                  }, busy ? t('wordbook.deleting') : t('wordbook.delete'))),
              )
            })
          : null,
      ),
    ),
  )
}

/** 复习视图：只在打开时读取 /readkit/api/learning?action=review。 */
function ReviewView({ t, onBack }: { t: Translate, onBack(): void }) {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [stats, setStats] = useState<VocabStats | null>(null)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [error, setError] = useState('')
  const [gradeError, setGradeError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reloads, setReloads] = useState(0)
  const [finished, setFinished] = useState(0)

  useEffect(() => {
    let live = true
    setCards(null)
    setStats(null)
    setIndex(0)
    setRevealed(false)
    setError('')
    setGradeError('')
    setFinished(0)
    fetch(learningUrl('review'))
      .then(async response => {
        const data = await learningReply(response)
        if (!response.ok) throw new Error(learningErrorText(t, data, 'review.loadFailed'))
        if (!live) return
        setCards(cardsOf(data?.cards))
        setStats(validStats(data?.stats) ? data.stats : null)
      })
      .catch((errorValue: unknown) => {
        if (!live) return
        setCards([])
        setError(readableError(t, errorValue, 'review.loadFailed'))
      })
    return () => { live = false }
  }, [reloads])

  const list = Array.isArray(cards) ? cards : []
  const card = cards !== null && index < list.length ? list[index] : null
  const total = list.length

  async function grade(value: 1 | 2 | 3 | 4) {
    if (!card || busy || !revealed) return
    setBusy(true)
    setGradeError('')
    try {
      const response = await fetch(learningUrl('review'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: card.id, grade: value }),
      })
      const data = await learningReply(response)
      if (!response.ok) throw new Error(learningErrorText(t, data, 'review.gradeFailed'))
      if (validStats(data?.stats)) setStats(data.stats)
      setFinished(valueCount => valueCount + 1)
      setIndex(current => current + 1)
      setRevealed(false)
    } catch (errorValue) {
      setGradeError(readableError(t, errorValue, 'review.gradeFailed'))
    } finally {
      setBusy(false)
    }
  }

  const statsText = stats
    ? fill(t('review.stats'), {
        due: stats.due ?? 0,
        fresh: stats.fresh ?? 0,
        total: stats.total ?? 0,
      })
    : ''

  let content = null
  if (cards === null && !error) {
    content = h('div', { 'data-readkit-review-loading': '', className: 'rk-note' }, t('review.loading'))
  } else if (!error) {
    if (!card) {
      const finishedRound = finished > 0
      content = h('div', { 'data-readkit-review-done': '', className: 'rk-review-done' },
        h('div', null, finishedRound ? t('review.done') : t('review.empty')),
        finishedRound
          ? h('div', { className: 'rk-review-done-sub' },
              t('review.doneSub'),
              ' ',
              fill(t('review.finishedCount'), { count: finished }))
          : null,
      )
    } else {
      const sentence = String(card.example_en || card.sentence || '').trim()
      const cloze = sentence ? clozeSentence(sentence, card.en) : null
      // 正面绝不能露出目标词：挖空后若文本里仍残留该词（例如嵌在别的词中），退回中性提示。
      const clozeText = cloze ? cloze.map(part => part.text).join('') : ''
      const frontCloze = cloze && !clozeText.toLowerCase().includes(String(card.en ?? '').trim().toLowerCase())
        ? cloze
        : null
      const front = frontCloze
        ? frontCloze.map((part, partIndex) => (
            part.blank
              ? h('span', {
                  key: `blank-${partIndex}`,
                  style: { color: 'var(--rk-accent)', fontWeight: 600 },
                }, part.text)
              : h('span', { key: `text-${partIndex}` }, part.text)
          ))
        : t('review.promptNeutral')
      const displayExample = String(card.example_en || card.sentence || '')
      content = h('div', null,
        h('div', { 'data-readkit-review-progress': '', className: 'rk-review-meta' },
          fill(t('review.progress'), { index: index + 1, total })),
        h('div', { 'data-readkit-review-front': '', className: 'rk-review-front' }, front),
        revealed
          ? h('div', { 'data-readkit-review-back': '', className: 'rk-review-back' },
              h('strong', { 'data-readkit-review-word': '', className: 'rk-review-word' }, String(card.en ?? '')),
              card.phonetic
                ? h('div', { 'data-readkit-review-phonetic': '', className: 'rk-bar-meta' }, String(card.phonetic))
                : null,
              h('div', { 'data-readkit-review-zh': '', className: 'rk-review-zh' }, String(card.zh ?? '')),
              displayExample
                ? h('div', { 'data-readkit-review-example': '', className: 'rk-review-example' }, displayExample)
                : null,
              card.example_zh
                ? h('div', { 'data-readkit-review-example-zh': '', className: 'rk-review-example' }, String(card.example_zh))
                : null,
              card.mnemonic
                ? h('div', { 'data-readkit-review-mnemonic': '', className: 'rk-review-mnemonic' }, String(card.mnemonic))
                : null,
              h('div', { className: 'rk-review-actions' },
                h('button', {
                  type: 'button',
                  'data-readkit-review-speak': '',
                  onClick: () => { speakWord(card.en) },
                  className: 'rk-btn rk-btn-outline',
                }, h(Icon, { name: 'speak' }), t('review.speak'))),
            )
          : h('div', { className: 'rk-review-actions' },
              h('button', {
                type: 'button',
                'data-readkit-review-show': '',
                onClick: () => setRevealed(true),
                className: 'rk-btn rk-btn-primary',
              }, t('review.show'))),
        revealed
          ? h('div', { className: 'rk-grade-row' },
              ([1, 2, 3, 4] as const).map(value => {
                const preview = panelRecord(card.preview)
                  ? card.preview[value] ?? ''
                  : ''
                return h('button', {
                  key: value,
                  type: 'button',
                  'data-readkit-review-grade': String(value),
                  disabled: busy,
                  'aria-busy': busy ? true : undefined,
                  onClick: () => grade(value),
                  className: 'rk-grade-btn',
                },
                  h('span', null, t(`review.grade.${value}`)),
                  preview ? h('span', { className: 'rk-grade-preview' }, String(preview)) : null,
                )
              }),
            )
          : null,
        gradeError
          ? h('div', { 'data-readkit-review-error': '', role: 'alert', className: 'rk-error' }, gradeError)
          : null,
      )
    }
  }

  return h('div', { className: 'rk-view', 'data-readkit-review': '' },
    h('div', { className: 'rk-bar' },
      h(BackButton, {
        label: t('learning.close'),
        title: t('learning.closeTitle'),
        onClick: onBack,
        'data-readkit-back': '',
        'data-readkit-learning-close': '',
      }),
      h('span', { className: 'rk-bar-title' }, t('review.title')),
      statsText ? h('span', { className: 'rk-bar-meta' }, statsText) : null,
    ),
    h('div', { className: 'rk-scroll' },
      h('div', { className: 'rk-ui-page' },
        h('div', { className: 'rk-review-wrap' },
          statsText ? h('div', { className: 'rk-status' }, statsText) : null,
          error
            ? h('div', { 'data-readkit-review-error': '', role: 'alert', className: 'rk-error' },
                error,
                h('button', {
                  type: 'button',
                  'data-readkit-review-retry': '',
                  onClick: () => setReloads(value => value + 1),
                  className: 'rk-btn rk-btn-outline',
                  style: { marginLeft: 8 },
                }, t('review.retry')))
            : null,
          content,
        ),
      ),
    ),
  )
}
