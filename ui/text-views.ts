// React and h are provided by the DSH client factory.
declare const h: typeof React.createElement

const Paragraphs = React.memo(function Paragraphs({ text, highlight }: { text: string, highlight: { start: number, end: number } | null }) {
  const paragraphs = React.useMemo(() => splitParagraphs(text), [text])
  return paragraphs.map((part, index) => {
    let children
    if (highlight && highlight.start < part.end && highlight.end > part.start) {
      const start = Math.max(highlight.start, part.start) - part.start
      const end = Math.min(highlight.end, part.end) - part.start
      children = [
        part.text.slice(0, start),
        h('mark', { key: 'hit', 'data-readkit-hit': '' }, part.text.slice(start, end)),
        part.text.slice(end),
      ]
    } else {
      children = [part.text]
    }
    return h('p', { key: index }, children)
  })
})

const ParallelText = React.memo(function ParallelText({ sourceBlocks, translationBlocks }: { sourceBlocks: string[], translationBlocks: string[] }) {
  return h('div', { 'data-readkit-parallel': '', className: 'rk-prose rk-parallel' },
    Array.from({ length: Math.max(sourceBlocks.length, translationBlocks ? translationBlocks.length : 0) }, (_, index) => h('div', {
      key: index,
      'data-readkit-pair': '',
      className: 'rk-pair',
    },
      h('div', { 'data-readkit-src': '', className: 'rk-pair-col' }, String(sourceBlocks[index] ?? '')),
      h('div', { 'data-readkit-zh': '', className: 'rk-pair-col rk-pair-zh' }, String(translationBlocks?.[index] ?? '')),
    )))

})

const ChineseText = React.memo(function ChineseText({ translatedTitle, translationBlocks }: { translatedTitle: string, translationBlocks: string[] }) {
  return h('div', { 'data-readkit-zh-only': '', className: 'rk-prose rk-zh-only' },
    translatedTitle
      ? h('h2', { 'data-readkit-zh-title': '', className: 'rk-zh-title' }, translatedTitle)
      : null,
    (translationBlocks || []).map((block, index) => h('p', {
      key: index,
      'data-readkit-zh': '',
      className: 'rk-zh-block',
    }, String(block ?? ''))),
  )
})
