// Supplied by the existing DSH factory. Nothing is imported at runtime.
declare const useState: typeof React.useState
declare const useRef: typeof React.useRef
declare const useEffect: typeof React.useEffect
type Translate = (key: LabelKey) => string
type Message = { role: 'user' | 'assistant', content: string }
type MarkedToken = { type: 'text', text: string } | { type: 'mark', visible: string, hint: string }
// The host accepts older cards with just a word. Coerce display fields
// only when used and keep the original id when submitting a grade.
type Card = { en: string } & Partial<Record<
  'id' | 'zh' | 'phonetic' | 'pos' | 'mnemonic' | 'example_en' | 'example_zh'
  | 'sentence' | 'dueAt' | 'state' | 'preview', unknown>>
type VocabStats = { total: number, due: number, fresh: number }

function panelRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const NS = 'readkit'
const WARNING_KEYS: Readonly<Record<string, LabelKey>> = {
  SCANNED_PDF: 'import.warnScanned',
  LOW_TEXT: 'import.warnLowText',
  KEPT_BOTH: 'import.keptBoth',
  OCR_USED: 'import.warnOcr',
}
const fill = (template: string, values: Record<string, unknown>) => String(template).replace(/\{(\w+)\}/g, (match: string, key: string) => (
  values[key] === undefined ? match : String(values[key])
))
const STUDIO_BASE = '/readkit/api/studio'
const nextFrame = (callback: () => void) => {
  try {
    if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  } catch { /* ignore */ }
  return setTimeout(callback, 0)
}
// 插图本版本名形如 05-v2；取最大版本号。
const editionVersionOf = (edition?: Record<string, unknown>) => {
  const match = /-v(\d+)$/i.exec(String(edition?.edition ?? ''))
  return match ? Number(match[1]) : 0
}
// ------------------------------------------------------------ 学习层公共工具
const LEARNING_BASE = '/readkit/api/learning'
const STUDY_LEVELS = ['A2', 'B1', 'B2', 'C1', 'gk', 'cet4', 'cet6', 'ky'] as const
type StudyLevel = typeof STUDY_LEVELS[number]
function isStudyLevel(value: unknown): value is StudyLevel {
  return STUDY_LEVELS.some(level => level === value)
}
// 由 apply(ctx) 注入读取当前 UI locale 的闭包；测试/旧宿主的 locale 服务缺 getLocale 时回落 zh。
let readActiveLocale: (() => unknown) | null = null
const learningLang = () => {
  try {
    const active = typeof readActiveLocale === 'function' ? readActiveLocale() : undefined
    if (typeof active !== 'string' || active === '') return 'zh'
    return active === 'zh' ? 'zh' : 'en'
  } catch {
    return 'zh'
  }
}
const learningUrl = (action: string, params?: Record<string, unknown>) => {
  const query = new URLSearchParams()
  if (action) query.set('action', action)
  if (params && typeof params === 'object') {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue
      query.set(key, String(value))
    }
  }
  // 解释语言跟随当前 UI locale，且在请求时读取；调用方传入的 lang 也以当前 locale 为准。
  query.set('lang', learningLang())
  const text = query.toString()
  return text ? `${LEARNING_BASE}?${text}` : LEARNING_BASE
}
// 新接口失败时优先展示 Host 返回的可读 error，其次用本地文案。
const learningErrorText = (t: Translate, data: unknown, fallbackKey: LabelKey) => {
  const raw = panelRecord(data) && typeof data.error === 'string' ? data.error.trim() : ''
  return raw || t(fallbackKey)
}
// 把网络层异常（TypeError: Failed to fetch 等）也映射成可读的本地文案。
const readableError = (t: Translate, error: unknown, fallbackKey: LabelKey) => {
  const name = panelRecord(error) && error.name
  const message = panelRecord(error) && typeof error.message === 'string' ? error.message.trim() : ''
  if (!message || name === 'TypeError'
    || /failed to fetch|fetch failed|networkerror|load failed/i.test(message)) {
    return t(fallbackKey)
  }
  return message
}
const escapeRegExp = (value: string) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// 双击/选中得到的文本：去掉首尾标点与空白，只接受 1-8 个英文词/短语。
const cleanWordSelection = (raw: unknown) => {
  let value = String(raw ?? '').replace(/\s+/g, ' ').trim()
  value = value.replace(/^[^A-Za-z'\u2019-]+/, '').replace(/[^A-Za-z'\u2019-]+$/, '').trim()
  if (!value || value.length > 80) return ''
  if (!/^[A-Za-z][A-Za-z'\u2019-]*(?: [A-Za-z][A-Za-z'\u2019-]*){0,7}$/.test(value)) return ''
  return value
}
// 从选区所在位置截取原句，供查词作为语境。
const sentenceForSelection = (selection: Selection | null, container: Node | null) => {
  try {
    if (!selection || selection.rangeCount === 0 || !container) return ''
    const range = selection.getRangeAt(0)
    if (!container.contains(range.commonAncestorContainer)) return ''
    const full = String(container.textContent ?? '')
    const beforeRange = document.createRange()
    beforeRange.selectNodeContents(container)
    beforeRange.setEnd(range.startContainer, range.startOffset)
    const start = beforeRange.toString().length
    const selected = String(range.toString() || '')
    const end = Math.min(full.length, start + selected.length)
    if (start < 0 || start > full.length) return ''
    const before = full.slice(0, start)
    const after = full.slice(end)
    const stops = ['. ', '! ', '? ', '\n', '\u3002', '\uff01', '\uff1f']
    let left = -1
    for (const stop of stops) {
      const at = before.lastIndexOf(stop)
      if (at > left) left = at
    }
    let right = after.length
    for (const stop of stops) {
      const at = after.indexOf(stop)
      if (at >= 0 && at < right) right = at + 1
    }
    let sentence = (before.slice(left < 0 ? 0 : left + 1)
      + full.slice(start, end) + after.slice(0, right)).trim()
    if (sentence.length > 500) sentence = sentence.slice(0, 500)
    return sentence
  } catch {
    return ''
  }
}
const normalizeLookupEntry = (entry: unknown, fallbackWord: string) => {
  const source = panelRecord(entry) ? entry : {}
  const str = (value: unknown, fallback = '') => (
    typeof value === 'string' ? value : (value === undefined || value === null ? fallback : String(value))
  )
  return {
    word: str(source.word, fallbackWord).trim() || fallbackWord,
    phonetic: str(source.phonetic),
    pos: str(source.pos),
    meaning_zh: str(source.meaning_zh),
    example_en: str(source.example_en),
    example_zh: str(source.example_zh),
    mnemonic: str(source.mnemonic),
  }
}
// 把文本按 [[visible|hint]] 拆成纯文本 token 与可点击标记；不配对的 [[ 留在文本里。
const parseMarkedText = (text: string) => {
  const source = String(text ?? '')
  const tokens: MarkedToken[] = []
  const re = /\[\[([^[\]|\n]{1,80})\|([^[\]\n]{1,80})\]\]/g
  let last = 0
  let match
  while ((match = re.exec(source)) !== null) {
    if (match.index > last) tokens.push({ type: 'text', text: source.slice(last, match.index) })
    tokens.push({ type: 'mark', visible: match[1], hint: match[2] })
    last = match.index + match[0].length
    if (match[0].length === 0) re.lastIndex += 1
  }
  if (last < source.length) tokens.push({ type: 'text', text: source.slice(last) })
  if (tokens.length === 0) tokens.push({ type: 'text', text: source })
  return tokens
}
const plainTextOfTokens = (tokens: MarkedToken[]) => tokens
  .map(token => (token.type === 'mark' ? token.visible : token.text))
  .join('')
// 挖空：把目标词（允许 0-3 个字母的屈折后缀）替换成 ＿＿；找不到返回 null。
const clozeSentence = (text: string, word: string) => {
  const source = String(text ?? '')
  const target = String(word ?? '').trim()
  if (!source || !target) return null
  const re = new RegExp(`(?<![A-Za-z])(${escapeRegExp(target)}[a-z]{0,3})(?![A-Za-z])`, 'gi')
  const parts: { text: string, blank?: boolean }[] = []
  let last = 0
  let match
  while ((match = re.exec(source)) !== null) {
    if (match.index > last) parts.push({ text: source.slice(last, match.index) })
    parts.push({ text: '\uff3f\uff3f', blank: true })
    last = match.index + match[0].length
    if (match[0].length === 0) re.lastIndex += 1
  }
  if (parts.length === 0) return null
  if (last < source.length) parts.push({ text: source.slice(last) })
  return parts
}
const speakFallback = (text: string) => {
  try {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null
    if (!synth || typeof synth.speak !== 'function') return
    const Ctor = typeof SpeechSynthesisUtterance === 'function'
      ? SpeechSynthesisUtterance
      : (typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null)
    if (!Ctor) return
    const utterance = new Ctor(String(text))
    utterance.lang = 'en-US'
    if (typeof synth.cancel === 'function') synth.cancel()
    synth.speak(utterance)
  } catch {
    // 浏览器语音不可用时安静失败
  }
}
// 发音：优先 DSH TTS 返回的 WAV；fetch/解码/播放任一步失败都回退浏览器语音。
const speakWord = async (text: string) => {
  const word = String(text ?? '').trim()
  if (!word) return
  let played = false
  try {
    const response = await fetch(learningUrl('tts', { word }))
    if (response.ok) {
      const blob = await response.blob()
      if (blob && blob.size > 0
        && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        && typeof Audio === 'function') {
        const url = URL.createObjectURL(blob)
        try {
          const audio = new Audio(url)
          await new Promise<void>((resolve, reject: (reason: unknown) => void) => {
            let settled = false
            const finish = (ok: boolean) => {
              if (settled) return
              settled = true
              if (ok) resolve()
              else reject(new Error('audio playback failed'))
            }
            audio.onerror = () => finish(false)
            try {
              const playing = audio.play()
              if (playing && typeof playing.then === 'function') {
                playing.then(() => finish(true), () => finish(false))
              } else {
                finish(true)
              }
            } catch {
              finish(false)
            }
          })
          played = true
        } finally {
          try {
            window.setTimeout(() => {
              try { if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url) } catch { /* ignore */ }
            }, 1500)
          } catch { /* ignore */ }
        }
      }
    }
  } catch {
    played = false
  }
  if (!played) speakFallback(word)
}
const recomputeVocabStats = (previous: VocabStats | null, cards: Card[]) => {
  const now = Date.now()
  let due = 0
  let fresh = 0
  let nextDue = null
  for (const card of Array.isArray(cards) ? cards : []) {
    const at = Date.parse(String(card?.dueAt ?? ''))
    if (Number.isFinite(at) && at <= now) due += 1
    if (card?.state === 'new') fresh += 1
    if (Number.isFinite(at) && at > now && (nextDue === null || at < nextDue)) nextDue = at
  }
  return {
    ...(previous && typeof previous === 'object' ? previous : {}),
    total: Array.isArray(cards) ? cards.length : 0,
    due,
    fresh,
    nextDueAt: nextDue === null ? null : new Date(nextDue).toISOString(),
  }
}

// 把客户端传来的对话裁剪到 Host 可接受的规模（约 20 条 / 24k 字符），并保证最后一条是用户消息。
const trimAskHistory = (messages: Message[]) => {
  let list = (Array.isArray(messages) ? messages : [])
    .filter(message => message && (message.role === 'user' || message.role === 'assistant'))
    .map(message => ({ role: message.role, content: String(message.content ?? '') }))
  if (list.length > 20) list = list.slice(list.length - 20)
  let total = list.reduce((sum, message) => sum + message.content.length, 0)
  while (list.length > 1 && total > 24000) {
    total -= list[0].content.length
    list = list.slice(1)
  }
  while (list.length > 1 && list[0].role !== 'user') list = list.slice(1)
  return list
}
