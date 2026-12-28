// React and h are provided by the DSH client factory.
declare const h: typeof React.createElement

type TextHit = { start: number, end: number } | null

// Imported chapters can start with a generated heading and the author's H1.
// Promote the latter only for a numbered fallback, never over a named chapter.
function chapterHeading(text: string, title: string) {
  const first = /^\s*#[ \t]+([^\r\n]+?)[ \t]*(?:\r?\n[ \t]*\r?\n|$)/.exec(text)
  if (!first || first[1] !== title) return { title, skip: 0, start: -1 }
  const second = /^第 \d+ 部分$/.test(title)
    && /^\s*#[ \t]+([^\r\n]+?)[ \t]*(?:\r?\n[ \t]*\r?\n|$)/.exec(text.slice(first[0].length))
  return second
    ? { title: second[1], skip: 2, start: first[0].length + second[0].indexOf(second[1]) }
    : { title, skip: 1, start: first[0].indexOf(title) }
}

function markedText(text: string, offset: number, highlight: TextHit) {
  if (offset < 0 || !highlight || highlight.end <= offset || highlight.start >= offset + text.length) return text
  const start = Math.max(0, highlight.start - offset)
  const end = highlight.end - offset
  return [text.slice(0, start), h('mark', { key: 'hit', 'data-readkit-hit': '' }, text.slice(start, end)), text.slice(end)]
}

const Paragraphs = React.memo(function Paragraphs({ text, highlight, skip }: { text: string, highlight: TextHit, skip: number }) {
  const paragraphs = React.useMemo(() => splitParagraphs(text), [text])
  return paragraphs.map((part, index) => {
    const prefix = /^#{1,6}[ \t]+(?=[^\r\n]+$)/.exec(part.text)?.[0]
    if (prefix) {
      const start = part.start + prefix.length
      const hit = highlight && highlight.start < part.end && highlight.end > part.start
      // Keep a DOM slot for each source block so saved anchors stay compatible.
      if (index < skip && (!hit || (index === skip - 1 && highlight.start >= start))) {
        return h('span', { key: index, hidden: true })
      }
      if (!hit || highlight.start >= start) {
        return h('h2', { key: index, className: 'rk-section-heading' },
          markedText(part.text.slice(prefix.length), start, highlight))
      }
    }
    return h('p', { key: index }, markedText(part.text, part.start, highlight))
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
