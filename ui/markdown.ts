/** 聊天回答是 Markdown；这里用纯元素渲染常用子集，避免显示 ** / ## 原样符号，也不使用 innerHTML。 */
function askInline(text: string, keyPrefix: string) {
  const value = String(text ?? '')
  if (!value) return null
  const parts: React.ReactNode[] = []
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0
  let match
  while ((match = pattern.exec(value)) !== null) {
    if (match.index > last) parts.push(value.slice(last, match.index))
    const key = `${keyPrefix}-${parts.length}`
    if (match[1] !== undefined) parts.push(h('strong', { key }, match[1]))
    else parts.push(h('code', { key }, match[2]))
    last = pattern.lastIndex
  }
  if (last < value.length) parts.push(value.slice(last))
  return parts
}

function renderAskMarkdown(text: string) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n')
  const blocks: React.ReactNode[] = []
  let paragraphs: string[] = []
  let list: { ordered: boolean, items: string[] } | null = null
  let code: string[] | null = null
  const pushParagraph = () => {
    if (paragraphs.length === 0) return
    const body = paragraphs.join('\n')
    blocks.push(h('p', { key: `p-${blocks.length}` }, askInline(body, `p-${blocks.length}`)))
    paragraphs = []
  }
  const flushList = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    const items = list.items.map((item, index) => h('li', {
      key: `li-${index}`,
    }, askInline(item, `li-${blocks.length}-${index}`)))
    blocks.push(h(Tag, { key: `l-${blocks.length}` }, items))
    list = null
  }
  const lines = source.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fence = /^\s*```/.test(line)
    if (code) {
      if (fence) {
        blocks.push(h('pre', {
          key: `code-${blocks.length}`,
          className: 'rk-ask-code',
        }, h('code', null, code.join('\n'))))
        code = null
      } else {
        code.push(line)
      }
      continue
    }
    if (fence) {
      pushParagraph()
      flushList()
      code = []
      continue
    }
    if (!line.trim()) {
      pushParagraph()
      flushList()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      pushParagraph()
      flushList()
      const level = Math.min(4, Math.max(2, heading[1].length + 1))
      blocks.push(h(`h${level}`, {
        key: `h-${blocks.length}`,
        className: `rk-ask-md-h rk-ask-md-h${level}`,
      }, askInline(heading[2], `h-${blocks.length}`)))
      continue
    }
    const bullet = /^\s*([-*+])\s+(.*)$/.exec(line)
    const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    const listItem = bullet || ordered
    if (listItem) {
      pushParagraph()
      const isOrdered = Boolean(ordered)
      if (!list || list.ordered !== isOrdered) {
        flushList()
        list = { ordered: isOrdered, items: [] }
      }
      list.items.push(listItem[2])
      continue
    }
    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      pushParagraph()
      flushList()
      blocks.push(h('blockquote', { key: `q-${blocks.length}` }, askInline(quote[1], `q-${blocks.length}`)))
      continue
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      pushParagraph()
      flushList()
      blocks.push(h('hr', { key: `hr-${blocks.length}` }))
      continue
    }
    if (list) flushList()
    paragraphs.push(line)
  }
  if (code) {
    blocks.push(h('pre', {
      key: `code-${blocks.length}`,
      className: 'rk-ask-code',
    }, h('code', null, code.join('\n'))))
  }
  pushParagraph()
  flushList()
  return blocks
}

// 把 Tab 焦点留在弹窗内：输入框、清空、停止、发送与关闭按钮之间循环。
function trapTab(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return
  const root = event.currentTarget
  if (!root || typeof root.querySelectorAll !== 'function') return
  const nodes = Array.from(root.querySelectorAll<HTMLElement & { disabled?: boolean }>(
    'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(node => !node.disabled && node.getAttribute('aria-hidden') !== 'true'
      && (node.getClientRects ? node.getClientRects().length > 0 : true))
  if (nodes.length === 0) return
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const active = typeof document !== 'undefined' ? document.activeElement : null
  if (event.shiftKey) {
    if (active === first || !root.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (active === last || !root.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}
