/**
 * readkit — 右侧栏「读书库」单面板阅读工作台（Client 端）。
 *
 * 一个面板的视图栈：书架 → 目录 → 阅读器 → 插图本；生词本 / 复习为同级视图。
 * 原文、译文、中外对照、中混英、英混中、难词注释都在阅读器顶部的模式栏里；
 * 翻译、插图本、问问 AI 都在面板内完成，不再新开对话或跳转会话。
 * 阅读原文不经过模型、不占上下文；只有用户显式点击的动作才会调用模型。
 */
window.__ModuleLoader__.load({
  id: 'dsh-readkit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useLayoutEffect } = React

    const NS = 'readkit'
    const ACCEPT = '.epub,.pdf,.docx,.txt,.md,.markdown,.html,.htm,.xhtml,.mobi,.azw3,.fb2'
    const SUPPORTED_EXT = new Set(ACCEPT.split(','))
    const MAX_IMPORT_BYTES = 50 * 1024 * 1024
    const ERROR_KEYS = {
      UNSUPPORTED_FORMAT: 'import.unsupported',
      TOO_LARGE: 'import.tooLarge',
      EMPTY_FILE: 'import.errorEmpty',
      INGEST_FAILED: 'import.errorIngest',
      IMPORT_FAILED: 'import.errorGeneric',
      NO_TEXT: 'import.errorNoText',
    }
    const WARNING_KEYS = {
      SCANNED_PDF: 'import.warnScanned',
      LOW_TEXT: 'import.warnLowText',
      KEPT_BOTH: 'import.keptBoth',
      OCR_USED: 'import.warnOcr',
    }
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) => (
      values[key] === undefined ? match : String(values[key])
    ))
    // 视图栈里允许出现的地方：书架、目录、阅读器、插图本、生词本、复习。
    const READING_MODES = ['original', 'parallel', 'zh', 'mixed-zh-en', 'mixed-en-zh', 'annotate']
    const STUDY_MODES = new Set(['annotate', 'mixed-zh-en', 'mixed-en-zh'])
    const isStudyMode = (mode) => STUDY_MODES.has(mode)
    const STUDIO_BASE = '/readkit/api/studio'
    const nextFrame = (callback) => {
      try {
        if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
      } catch { /* ignore */ }
      return setTimeout(callback, 0)
    }
    // 插图本版本名形如 05-v2；取最大版本号。
    const editionVersionOf = (edition) => {
      const match = /-v(\d+)$/i.exec(String(edition?.edition ?? ''))
      return match ? Number(match[1]) : 0
    }
    // ------------------------------------------------------------ 学习层公共工具
    const LEARNING_BASE = '/readkit/api/learning'
    const STUDY_LEVELS = ['A2', 'B1', 'B2', 'C1', 'gk', 'cet4', 'cet6', 'ky']
    // 由 apply(ctx) 注入读取当前 UI locale 的闭包；测试/旧宿主的 locale 服务缺 getLocale 时回落 zh。
    let readActiveLocale = null
    const learningLang = () => {
      try {
        const active = typeof readActiveLocale === 'function' ? readActiveLocale() : undefined
        if (typeof active !== 'string' || active === '') return 'zh'
        return active === 'zh' ? 'zh' : 'en'
      } catch {
        return 'zh'
      }
    }
    const learningUrl = (action, params) => {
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
    const learningErrorText = (t, data, fallbackKey) => {
      const raw = data && typeof data.error === 'string' ? data.error.trim() : ''
      return raw || t(fallbackKey)
    }
    // 把网络层异常（TypeError: Failed to fetch 等）也映射成可读的本地文案。
    const readableError = (t, error, fallbackKey) => {
      const name = error && error.name
      const message = error && typeof error.message === 'string' ? error.message.trim() : ''
      if (!message || name === 'TypeError'
        || /failed to fetch|fetch failed|networkerror|load failed/i.test(message)) {
        return t(fallbackKey)
      }
      return message
    }
    const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // 双击/选中得到的文本：去掉首尾标点与空白，只接受 1-8 个英文词/短语。
    const cleanWordSelection = (raw) => {
      let value = String(raw ?? '').replace(/\s+/g, ' ').trim()
      value = value.replace(/^[^A-Za-z'\u2019-]+/, '').replace(/[^A-Za-z'\u2019-]+$/, '').trim()
      if (!value || value.length > 80) return ''
      if (!/^[A-Za-z][A-Za-z'\u2019-]*(?: [A-Za-z][A-Za-z'\u2019-]*){0,7}$/.test(value)) return ''
      return value
    }
    // 从选区所在位置截取原句，供查词作为语境。
    const sentenceForSelection = (selection, container) => {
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
    const normalizeLookupEntry = (entry, fallbackWord) => {
      const source = entry && typeof entry === 'object' ? entry : {}
      const str = (value, fallback = '') => (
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
    const parseMarkedText = (text) => {
      const source = String(text ?? '')
      const tokens = []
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
    const plainTextOfTokens = (tokens) => tokens
      .map(token => (token.type === 'mark' ? token.visible : token.text))
      .join('')
    // 挖空：把目标词（允许 0-3 个字母的屈折后缀）替换成 ＿＿；找不到返回 null。
    const clozeSentence = (text, word) => {
      const source = String(text ?? '')
      const target = String(word ?? '').trim()
      if (!source || !target) return null
      const re = new RegExp(`(?<![A-Za-z])(${escapeRegExp(target)}[a-z]{0,3})(?![A-Za-z])`, 'gi')
      const parts = []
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
    const speakFallback = (text) => {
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
    const speakWord = async (text) => {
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
              await new Promise((resolve, reject) => {
                let settled = false
                const finish = (ok) => {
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
    const recomputeVocabStats = (previous, cards) => {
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
    const importErrorText = (t, status, data) => {
      if (status === 401 || status === 403) return t('import.errorUnauthorized')
      const key = ERROR_KEYS[String(data?.code ?? '')]
      return key ? t(key) : t('import.errorGeneric')
    }
    // 按空行把纯文本拆成段落，同时保留每段在原文里的字符区间（用于搜索命中高亮）。
    const splitParagraphs = (source) => {
      const text = String(source ?? '')
      const parts = []
      const pushPart = (from, to) => {
        let start = from
        let end = to
        while (start < end && /\s/.test(text[start])) start += 1
        while (end > start && /\s/.test(text[end - 1])) end -= 1
        if (end > start) parts.push({ text: text.slice(start, end), start, end })
      }
      // 源文件常带 CRLF（\r\n）；必须把 "\r\n\r\n" 也识别为空行分隔，
      // 同时让 match.index 保持原始字符偏移，供搜索命中/跳转高亮使用。
      const re = /(?:\r?\n[ \t]*){2,}/g
      let last = 0
      let match
      while ((match = re.exec(text)) !== null) {
        pushPart(last, match.index)
        last = match.index + match[0].length
      }
      pushPart(last, text.length)
      if (parts.length === 0 && text.trim().length > 0) {
        const trimmed = text.trim()
        const start = text.indexOf(trimmed)
        parts.push({ text: trimmed, start, end: start + trimmed.length })
      }
      return parts
    }
    // 把客户端传来的对话裁剪到 Host 可接受的规模（约 20 条 / 24k 字符），并保证最后一条是用户消息。
    const trimAskHistory = (messages) => {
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

    // ------------------------------------------------------------ 图标（authored inline SVG）
    // 统一 16px 网格、1.5 描边、圆端点；所有图标都随 currentColor 着色，不依赖外部字体或图片。
    const ICON_SHAPES = {
      chevronLeft: ['M9.8 3.2 5 8l4.8 4.8'],
      chevronRight: ['M6.2 3.2 11 8l-4.8 4.8'],
      close: ['M4 4l8 8', 'M12 4l-8 8'],
      search: ['M6.7 10.4a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4Z', 'M9.4 9.4 13 13'],
      bookmark: ['M4.4 2.6h7.2v10.8L8 10.8l-3.6 2.6z'],
      bookmarkFilled: ['M4.4 2.6h7.2v10.8L8 10.8l-3.6 2.6z'],
      expand: ['M2.6 6V2.6H6', 'M13.4 6V2.6H10', 'M2.6 10v3.4H6', 'M13.4 10v3.4H10'],
      collapse: ['M5.6 2.9V5.6H2.9', 'M10.4 2.9V5.6h2.7', 'M5.6 13.1V10.4H2.9', 'M10.4 13.1V10.4h2.7'],
      ask: ['M2.8 3.3h10.4v6.6H8.2L5.2 12.3V9.9H2.8z'],
      image: ['M2.7 3.2h10.6v9.6H2.7z', 'M2.9 10.9 6 8.1l2.1 1.9 1.7-1.4 3.2 2.7', 'M5.6 6.3a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8Z'],
      refresh: ['M13 8a5 5 0 1 1-1.4-3.5', 'M13.2 2.8v2.6h-2.6'],
      plus: ['M8 3.2v9.6', 'M3.2 8h9.6'],
      check: ['M3 8.3 6.4 11.4 13 4.6'],
      arrowLeft: ['M12.8 8H3.4', 'M7 3.6 2.6 8 7 12.4'],
      arrowRight: ['M3.2 8h9.4', 'M9 3.6 13.4 8 9 12.4'],
      speak: ['M2.8 6h2.1L7.6 3.7v8.6L4.9 9.9H2.8z', 'M9.8 5.6a3.4 3.4 0 0 1 0 4.8', 'M11.5 4.1a5.8 5.8 0 0 1 0 7.8'],
      book: ['M2.6 4.1c1.8-.8 3.6-.8 5.4 0v7.8c-1.8-.8-3.6-.8-5.4 0z', 'M13.4 4.1c-1.8-.8-3.6-.8-5.4 0v7.8c1.8-.8 3.6-.8 5.4 0z'],
      wordbook: ['M3.4 2.6h7.2v10.8H3.4z', 'M3.4 5.4h7.2', 'M6 2.6v10.8'],
      cards: ['M2.6 4.2h7v8.2h-7z', 'M5.4 2.6h8v8.2', 'M4.4 6.6h3.4', 'M4.4 8.6h2.4'],
      square: ['M3.4 3.4h9.2v9.2H3.4z'],
      dot: ['M8 9.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z'],
      star: ['M8 2.4l1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11.1 4.6 12.9l.7-3.8L2.5 6.4l3.8-.5z'],
      type: ['M3.4 12.8 7.4 3.2h1.2l4 9.6', 'M4.8 9.6h6.4'],
      minus: ['M3.2 8h9.6'],
    }
    function Icon({ name, size = 14, className }) {
      const shapes = ICON_SHAPES[name] || ICON_SHAPES.dot
      const filled = name === 'bookmarkFilled' || name === 'dot'
      return h('svg', {
        className: className ? `rk-icon ${className}` : 'rk-icon',
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: filled ? 0 : 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, shapes.map((d, index) => h('path', { key: index, d })))
    }

    // ------------------------------------------------------------ 文案（zh / en 成对）
    // locale 字典是扁平的点号键，与宿主其它插件一致；新增字符串都同时提供中英文。
    const dictionaries = {
      zh: {
        'tab.title': '读书库',
        'tab.description': '书架、原文/译文/混读阅读与插图本；可直接添加本地书籍',
        'error': '读取失败',
        'common.retry': '重试',
        'common.close': '关闭',
        'shelf.loading': '读取书库…',
        'shelf.upgradeRisk': '书库位于插件目录。升级前请备份书库，并把 library 配置到独立目录。',
        'shelf.empty': '书库是空的。点右上角“添加书籍”导入一本。',
        'shelf.back': '书架',
        'shelf.backTitle': '返回书架',
        'book.loadFailed': '读取书籍目录失败，请稍后重试。',
        'book.chapters': '章',
        'reading.saveFailed': '无法保存到本地书库。请检查书库权限和 reading.json 文件。',
        'reading.conflict': '其他窗口已更新阅读记录。本次更改未覆盖它，请刷新后继续。',
        'reading.resume': '继续阅读',
        'reading.position': '第 {no} 章 · 本章 {percent}%',
        'reading.count': '读完 {read}/{total} 章',
        'reading.notes': '笔记 {notes} 章',
        'reading.mark': '标记为读完',
        'reading.undo': '已读完，点击撤销',
        'reading.hasNotes': '有学习笔记',
        'book.remove': '移除',
        'book.removing': '移除中…',
        'book.removeTitle': '从书库移除这本书（不删除原文件）',
        'book.removeConfirm': '从书库移除《{title}》？只会删除书库中的副本（含章节、译文、插图本、笔记等派生文件），不会删除原文件。',
        'book.removeFailed': '移除失败，请稍后重试。',
        'chapter.pages': '第 {pages} 页',
        'chapter.words': '{chars} 字',
        'chapter.label': '第 {no} 章',
        'chapter.translationReady': '译文已就绪',
        'chapter.translationStale': '译文待更新',
        'chapter.translationNone': '尚无译文',
        'chapter.zhSource': '中文原章',
        'reader.back': '目录',
        'reader.backTitle': '返回书籍目录',
        'reader.loading': '读取原文…',
        'reader.prev': '上一章',
        'reader.next': '下一章',
        'reader.end': '本章完',
        'reader.studyReturn': '返回原文',
        'mode.group': '阅读方式',
        'mode.readGroup': '正文与译文',
        'mode.studyGroup': '混读与注释',
        'mode.original': '原文',
        'mode.parallel': '中外对照',
        'mode.zh': '纯中文',
        'mode.mixedZhEn': '中混英',
        'mode.mixedEnZh': '英混中',
        'mode.annotate': '难词注释',
        'mode.whyLoading': '正在读取章节…',
        'mode.whyError': '章节未能读取',
        'mode.whyZhChapter': '中文原章无需翻译',
        'mode.whyNeedTranslate': '先译成中文',
        'mode.whyNotAligned': '译文段落尚未对齐',
        'mode.whyNoEnglishBase': '中文原章没有英文底本',
        'mode.whyNoAnnotate': '中文原章无需难词注释',
        'translate.button': '译成中文',
        'translate.retranslate': '重新翻译',
        'translate.title': '在面板内把这一章译成简体中文',
        'translate.hint': '本章还没有中文译文。',
        'translate.staleHint': '原文有变化，可以重新翻译本章。',
        'warning.aligned': '译文段落与原文尚未对齐，暂不提供中外对照。',
        'warning.stale': '原文已变化，译文或插图本可能已过时。',
        'illustrated.mark': '已有插图本',
        'illustration.open': '看插图本',
        'illustration.generate': '做成插图本',
        'illustration.openTitle': '打开这一章的插图本',
        'illustration.generateTitle': '在面板内为这一章制作插图本',
        'illustration.loading': '正在读取插图本列表…',
        'illustration.newtab': '在新标签打开',
        'illustration.back': '返回章节',
        'illustration.frameTitle': '插图本',
        'ask.button': '问问 AI',
        'ask.title': '问问 AI · 本章',
        'ask.failed': '问 AI 失败，请稍后重试。',
        'ask.first': '帮读这一章',
        'ask.placeholder': '追问这一章…',
        'ask.send': '发送',
        'ask.stop': '停止',
        'ask.clear': '清空',
        'ask.close': '关闭',
        'ask.retry': '重试',
        'ask.thinking': '正在思考…',
        'ask.stopped': '已停止生成。',
        'ask.empty': '可以就这一章继续提问。',
        'ask.roleUser': '你',
        'ask.roleAssistant': 'AI',
        'ask.selectionHint': '已带入当前选段',
        'refresh.button': '刷新',
        'refresh.title': '重新读取章节、译文与插图本列表',
        'import.button': '添加书籍',
        'import.busy': '导入中…',
        'import.formats': '支持 EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2，单本不超过 50 MB',
        'import.progress': '正在导入 {name}…',
        'import.success': '已导入《{title}》· {chapters} 章',
        'import.failed': '导入失败',
        'import.unsupported': '不支持的格式，请选择 EPUB / PDF / DOCX / TXT / MD / HTML / MOBI / AZW3 / FB2。',
        'import.tooLarge': '文件不能超过 50 MB。',
        'import.errorEmpty': '文件是空的。',
        'import.errorIngest': '无法解析这个文件，可能已损坏或格式不被支持。',
        'import.errorUnauthorized': '登录状态已失效，请刷新页面后重试。',
        'import.errorNetwork': '无法连接本机服务，请刷新页面后重试。',
        'import.errorGeneric': '导入失败，请稍后重试。',
        'import.errorNoText': '没有提取到可读文字（可能是扫描版 PDF，且 OCR 未能识别）：请安装或切换 OCR 引擎——RapidOCR（pip install rapidocr onnxruntime）、macOS Apple Vision（pip install pyobjc-framework-Vision pyobjc-framework-Quartz）或系统 Tesseract，可用 READKIT_OCR_ENGINE 指定引擎或优先级链；也可用 readkit_pages 渲染页面转录为 Markdown 再导入。未导入任何章节，已有书籍不受影响。',
        'import.warnScanned': '疑似扫描版：几乎没有可提取的文字，当前只导入了极少量内容。扫描页需要先转写为文字再导入。',
        'import.warnLowText': '提取到的文字很少，可能是加密、图片版或提取失败。',
        'import.keptBoth': '已保留同名书及其学习记录，新书已另存。',
        'import.warnOcr': '已用 OCR 识别扫描页；识别结果可能有少量错误，建议对照原文。',
        'import.warnOther': '导入时出现提示，请检查书籍内容。',
        'search.placeholder': '搜索全书…',
        'search.button': '搜索',
        'search.clear': '清除',
        'search.searching': '搜索中…',
        'search.empty': '没有找到匹配内容',
        'search.results': '找到 {count} 条结果',
        'search.truncated': '仅显示前 {shown} 条，共 {total} 条',
        'search.line': '第 {line} 行',
        'search.failed': '搜索失败，请稍后重试。',
        'bookmark.section': '书签',
        'bookmark.empty': '还没有书签',
        'bookmark.add': '书签',
        'bookmark.remove': '已加书签',
        'bookmark.addTitle': '加入书签',
        'bookmark.removeTitle': '移除书签',
        'bookmark.failed': '书签操作失败，请稍后重试。',
        'learning.wordbook': '生词本',
        'learning.review': '复习',
        'learning.close': '返回',
        'learning.closeTitle': '返回上一级',
        'study.title': '学习阅读',
        'study.mode.annotate': '难词注释',
        'study.mode.mixed': '中英混读',
        'study.modeLabel': '学习模式',
        'study.directionLabel': '混读方向',
        'study.direction.zhEn': '中混英',
        'study.direction.enZh': '英混中',
        'study.direction.zhEnTitle': '中文底本，英文替换',
        'study.direction.enZhTitle': '英文原章底本，中文替换',
        'study.level': '等级',
        'study.ratio': '比例',
        'study.ratioHint': '仅中英混读使用，5-30',
        'study.generate': '生成',
        'study.generating': '生成中…',
        'study.close': '返回原文',
        'study.empty': '选好等级后点“生成”，只在点击时请求模型。',
        'study.configLoading': '检查模型服务…',
        'study.unavailable': '模型服务不可用：当前无法生成学习内容。',
        'study.configError': '读取模型配置失败，请稍后重试。',
        'study.generateFailed': '生成失败，请稍后重试。',
        'study.invalidResult': '生成结果格式不正确，请稍后重试。',
        'study.warningFallback': '部分段落未能生成标记，已回退为底本文本（{count} 段）。',
        'study.stats.annotate': '标注 {replacements} 处 · 词数 {words} · 覆盖率 {coverage}%',
        'study.stats.mixed': '替换 {replacements} 处 · 替换中文字 {replacedZhChars}/{totalZhChars} · 覆盖率 {coverage}%',
        'study.stats.mixedEnZh': '替换 {replacements} 处 · 替换英文词 {replacedWords}/{totalWords} · 覆盖率 {coverage}%',
        'study.stats.fallback': '回退 {fallbackBlocks} 段',
        'study.stats.none': '没有可显示的统计。',
        'study.level.A2': 'A2 入门',
        'study.level.B1': 'B1 进阶',
        'study.level.B2': 'B2 中高',
        'study.level.C1': 'C1 高级',
        'study.level.gk': 'gk 高考',
        'study.level.cet4': 'cet4 四级',
        'study.level.cet6': 'cet6 六级',
        'study.level.ky': 'ky 考研',
        'lookup.title': '查词',
        'lookup.loading': '查词中…',
        'lookup.failed': '查词失败，请稍后重试。',
        'lookup.close': '关闭',
        'lookup.speak': '发音',
        'lookup.save': '加入生词本',
        'lookup.saving': '保存中…',
        'lookup.saved': '已收藏',
        'lookup.saveFailed': '加入生词本失败，请稍后重试。',
        'lookup.phonetic': '音标',
        'lookup.pos': '词性',
        'lookup.meaning': '释义',
        'lookup.example': '例句',
        'lookup.exampleZh': '例句翻译',
        'lookup.mnemonic': '口诀',
        'wordbook.title': '生词本',
        'wordbook.loading': '读取生词本…',
        'wordbook.empty': '生词本还是空的。阅读时双击英文词即可查词并收藏。',
        'wordbook.error': '读取生词本失败，请稍后重试。',
        'wordbook.retry': '重试',
        'wordbook.delete': '删除',
        'wordbook.deleting': '删除中…',
        'wordbook.deleteFailed': '删除失败，请稍后重试。',
        'wordbook.stats': '共 {total} 词 · 到期 {due} · 新词 {fresh}',
        'wordbook.exportAnki': '导出 Anki',
        'wordbook.exportCsv': '导出 CSV',
        'review.title': '复习',
        'review.loading': '读取到期卡片…',
        'review.empty': '现在没有到期的卡片，稍后再来复习吧。',
        'review.done': '这一轮复习完了',
        'review.doneSub': '到期的词已按记忆强度排到下次。',
        'review.error': '操作失败，请稍后重试。',
        'review.gradeFailed': '评分失败，请稍后重试。',
        'review.loadFailed': '读取复习队列失败，请稍后重试。',
        'review.retry': '重试',
        'review.show': '显示答案',
        'review.grade.1': '重来',
        'review.grade.2': '困难',
        'review.grade.3': '一般',
        'review.grade.4': '简单',
        'review.promptNeutral': '还记得这个词的意思吗？',
        'review.progress': '第 {index} / {total} 张',
        'review.speak': '发音',
        'review.stats': '到期 {due} · 新词 {fresh} · 共 {total}',
        'review.finishedCount': '本轮完成 {count} 张',
        'immersive.enter': '沉浸阅读',
        'immersive.exit': '退出沉浸',
        'immersive.unavailable': '当前环境不支持全屏阅读',
        'appearance.title': '阅读外观',
        'appearance.button': '外观',
        'appearance.hint': '背景、字号、段落间距',
        'appearance.background': '背景',
        'appearance.fontSize': '字号',
        'appearance.paragraphSpacing': '段落间距',
        'appearance.smaller': '减小',
        'appearance.larger': '增大',
        'appearance.paper': '纸黄',
        'appearance.white': '白色',
        'appearance.night': '夜间',
        'appearance.green': '绿色',
        'appearance.fontXs': '很小',
        'appearance.fontS': '小',
        'appearance.fontM': '标准',
        'appearance.fontL': '大',
        'appearance.fontXl': '特大',
        'appearance.gapXs': '紧凑',
        'appearance.gapS': '较紧',
        'appearance.gapM': '标准',
        'appearance.gapL': '宽松',
        'appearance.gapXl': '很松',
        'reader.actions': '阅读操作',
        'job.translateTitle': '面板内翻译',
        'job.illustrateTitle': '插图本',
        'job.stage.queued': '排队中',
        'job.stage.init': '准备中',
        'job.stage.translating': '正在翻译',
        'job.stage.publishing': '正在发布',
        'job.stage.planning': '正在规划插图',
        'job.stage.figures': '正在绘制插图',
        'job.stage.assembling': '正在排版',
        'job.stage.done': '已完成',
        'job.stage.error': '失败',
        'job.stage.cancelled': '已取消',
        'job.translateDone': '译文已完成，可切换中外对照或纯中文阅读。',
        'job.illustrateDone': '插图本已完成。',
        'job.failed': '任务失败，请重试。',
        'job.cancelled': '已取消',
        'job.cancel': '取消',
        'job.dismiss': '关闭',
        'job.retry': '重试',
        'job.starting': '正在开始…',
        'job.startFailed': '无法开始任务，请稍后重试。',
        'job.notFound': '任务不存在或已过期。',
        'job.pollFailed': '无法读取任务进度，请稍后重试。',
        'job.cancelFailed': '无法取消任务，请稍后重试。',
      },
      en: {
        'tab.title': 'Reading library',
        'tab.description': 'Bookshelf, original/translated/mixed reading and illustrated editions; add local books here',
        'error': 'Request failed',
        'common.retry': 'Retry',
        'common.close': 'Close',
        'shelf.loading': 'Loading library…',
        'shelf.upgradeRisk': 'This library is inside the plugin folder. Back it up before upgrades and configure library outside the plugin.',
        'shelf.empty': 'The library is empty. Use Add book above to import one.',
        'shelf.back': 'Shelf',
        'shelf.backTitle': 'Back to the bookshelf',
        'book.loadFailed': 'Could not load the book’s contents. Try again.',
        'book.chapters': 'chapters',
        'reading.saveFailed': 'Could not save to the local library. Check write access and reading.json.',
        'reading.conflict': 'Another window updated this book. Reload to use its saved progress.',
        'reading.resume': 'Continue reading',
        'reading.position': 'Chapter {no} · {percent}% through',
        'reading.count': 'Read {read}/{total}',
        'reading.notes': 'With notes {notes}',
        'reading.mark': 'Mark as read',
        'reading.undo': 'Read · Undo',
        'reading.hasNotes': 'Study notes',
        'book.remove': 'Remove',
        'book.removing': 'Removing…',
        'book.removeTitle': 'Remove this book from the library (the original file is kept)',
        'book.removeConfirm': 'Remove “{title}” from the library? Only the library copy (chapters, translations, illustrated editions, notes and other derived files) is deleted; the original file is not touched.',
        'book.removeFailed': 'Could not remove the book. Try again.',
        'chapter.pages': 'p. {pages}',
        'chapter.words': '{chars} words',
        'chapter.label': 'Chapter {no}',
        'chapter.translationReady': 'Translation ready',
        'chapter.translationStale': 'Translation out of date',
        'chapter.translationNone': 'No translation',
        'chapter.zhSource': 'Chinese source',
        'reader.back': 'Contents',
        'reader.backTitle': 'Back to the contents',
        'reader.loading': 'Loading text…',
        'reader.prev': 'Previous',
        'reader.next': 'Next',
        'reader.end': 'End of chapter',
        'reader.studyReturn': 'Back to original',
        'mode.group': 'Reading mode',
        'mode.readGroup': 'Text and translation',
        'mode.studyGroup': 'Mixed reading and glosses',
        'mode.original': 'Original',
        'mode.parallel': 'Bilingual',
        'mode.zh': 'Chinese',
        'mode.mixedZhEn': 'Chinese + English',
        'mode.mixedEnZh': 'English + Chinese',
        'mode.annotate': 'Word glosses',
        'mode.whyLoading': 'Loading chapter…',
        'mode.whyError': 'The chapter could not be loaded',
        'mode.whyZhChapter': 'The chapter is already Chinese',
        'mode.whyNeedTranslate': 'Translate to Chinese first',
        'mode.whyNotAligned': 'The translation is not paragraph-aligned yet',
        'mode.whyNoEnglishBase': 'No English source text for this Chinese chapter',
        'mode.whyNoAnnotate': 'Word glosses need a non-Chinese chapter',
        'translate.button': 'Translate to Chinese',
        'translate.retranslate': 'Translate again',
        'translate.title': 'Translate this chapter into Simplified Chinese inside the panel',
        'translate.hint': 'This chapter has no Chinese translation yet.',
        'translate.staleHint': 'The source changed; you can translate this chapter again.',
        'warning.aligned': 'The translation is not paragraph-aligned with the original, so the bilingual view is unavailable.',
        'warning.stale': 'The original text has changed; the translation or illustrated edition may be out of date.',
        'illustrated.mark': 'Illustrated edition available',
        'illustration.open': 'View illustrated edition',
        'illustration.generate': 'Make illustrated edition',
        'illustration.openTitle': 'Open the illustrated edition of this chapter',
        'illustration.generateTitle': 'Make an illustrated edition of this chapter inside the panel',
        'illustration.loading': 'Loading illustrated editions…',
        'illustration.newtab': 'Open in new tab',
        'illustration.back': 'Back to chapter',
        'illustration.frameTitle': 'Illustrated edition',
        'ask.button': 'Ask AI',
        'ask.title': 'Ask AI · this chapter',
        'ask.failed': 'Ask AI failed. Try again.',
        'ask.first': 'Help me read this chapter',
        'ask.placeholder': 'Ask a follow-up about this chapter…',
        'ask.send': 'Send',
        'ask.stop': 'Stop',
        'ask.clear': 'Clear',
        'ask.close': 'Close',
        'ask.retry': 'Retry',
        'ask.thinking': 'Thinking…',
        'ask.stopped': 'Generation stopped.',
        'ask.empty': 'Ask anything about this chapter.',
        'ask.roleUser': 'You',
        'ask.roleAssistant': 'AI',
        'ask.selectionHint': 'Uses your current selection',
        'refresh.button': 'Refresh',
        'refresh.title': 'Reload the chapter, translation and illustrated editions',
        'import.button': 'Add book',
        'import.busy': 'Importing…',
        'import.formats': 'EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2, up to 50 MB',
        'import.progress': 'Importing {name}…',
        'import.success': 'Imported “{title}” · {chapters} chapters',
        'import.failed': 'Import failed',
        'import.unsupported': 'Unsupported format. Choose EPUB, PDF, DOCX, TXT, MD, HTML, MOBI, AZW3 or FB2.',
        'import.tooLarge': 'The file must be 50 MB or smaller.',
        'import.errorEmpty': 'The file is empty.',
        'import.errorIngest': 'Could not parse this file. It may be corrupt or use an unsupported variant.',
        'import.errorUnauthorized': 'Your sign-in has expired. Refresh the page and try again.',
        'import.errorNetwork': 'Could not reach the local service. Refresh the page and try again.',
        'import.errorGeneric': 'Import failed. Try again.',
        'import.errorNoText': 'No readable text could be extracted (the PDF may be scanned and OCR found no text). Install or switch an OCR engine: RapidOCR (pip install rapidocr onnxruntime), macOS Apple Vision (pip install pyobjc-framework-Vision pyobjc-framework-Quartz), or system Tesseract; use READKIT_OCR_ENGINE to choose an engine or a priority chain. Alternatively, render the pages with readkit_pages, transcribe them to Markdown, and import again. No chapters were imported. Existing books are unchanged.',
        'import.warnScanned': 'Likely a scanned PDF: almost no text could be extracted, so only a minimal amount was imported. Scanned pages need to be transcribed to text before importing.',
        'import.warnLowText': 'Very little text was extracted. The file may be encrypted, image-based, or failed to extract.',
        'import.keptBoth': 'Saved as a separate book. The original and its study records are unchanged.',
        'import.warnOcr': 'Scanned pages were read with OCR; the text may contain a few recognition errors—check against the original.',
        'import.warnOther': 'The import returned a notice; check the book content.',
        'search.placeholder': 'Search this book…',
        'search.button': 'Search',
        'search.clear': 'Clear',
        'search.searching': 'Searching…',
        'search.empty': 'No matches',
        'search.results': '{count} matches',
        'search.truncated': 'Showing first {shown} of {total}',
        'search.line': 'line {line}',
        'search.failed': 'Search failed. Try again.',
        'bookmark.section': 'Bookmarks',
        'bookmark.empty': 'No bookmarks yet',
        'bookmark.add': 'Bookmark',
        'bookmark.remove': 'Bookmarked',
        'bookmark.addTitle': 'Add bookmark',
        'bookmark.removeTitle': 'Remove bookmark',
        'bookmark.failed': 'Bookmark action failed. Try again.',
        'learning.wordbook': 'Wordbook',
        'learning.review': 'Review',
        'learning.close': 'Back',
        'learning.closeTitle': 'Back to the previous view',
        'study.title': 'Study reading',
        'study.mode.annotate': 'Word glosses',
        'study.mode.mixed': 'Mixed Chinese-English',
        'study.modeLabel': 'Study mode',
        'study.directionLabel': 'Mixed direction',
        'study.direction.zhEn': 'Chinese + English',
        'study.direction.enZh': 'English + Chinese',
        'study.direction.zhEnTitle': 'Chinese base, English replacements',
        'study.direction.enZhTitle': 'English source base, Chinese replacements',
        'study.level': 'Level',
        'study.ratio': 'Ratio',
        'study.ratioHint': 'Used by mixed reading, 5-30',
        'study.generate': 'Generate',
        'study.generating': 'Generating…',
        'study.close': 'Back to original',
        'study.empty': 'Pick a level, then click Generate. The model is only called on click.',
        'study.configLoading': 'Checking the model service…',
        'study.unavailable': 'Model service unavailable: study content cannot be generated right now.',
        'study.configError': 'Could not read the model config. Try again later.',
        'study.generateFailed': 'Generation failed. Try again.',
        'study.invalidResult': 'The generated result is not in the expected format. Try again.',
        'study.warningFallback': 'Some blocks could not be marked and fell back to the source text ({count} blocks).',
        'study.stats.annotate': '{replacements} marks · {words} words · {coverage}% coverage',
        'study.stats.mixed': '{replacements} replacements · {replacedZhChars}/{totalZhChars} Chinese characters replaced · {coverage}% coverage',
        'study.stats.mixedEnZh': '{replacements} replacements · {replacedWords}/{totalWords} English words replaced · {coverage}% coverage',
        'study.stats.fallback': '{fallbackBlocks} fallback blocks',
        'study.stats.none': 'No stats to show.',
        'study.level.A2': 'A2 Beginner',
        'study.level.B1': 'B1 Intermediate',
        'study.level.B2': 'B2 Upper intermediate',
        'study.level.C1': 'C1 Advanced',
        'study.level.gk': 'gk Gaokao',
        'study.level.cet4': 'cet4 CET-4',
        'study.level.cet6': 'cet6 CET-6',
        'study.level.ky': 'ky Postgraduate exam',
        'lookup.title': 'Look up',
        'lookup.loading': 'Looking up…',
        'lookup.failed': 'Lookup failed. Try again.',
        'lookup.close': 'Close',
        'lookup.speak': 'Pronounce',
        'lookup.save': 'Add to wordbook',
        'lookup.saving': 'Saving…',
        'lookup.saved': 'Saved',
        'lookup.saveFailed': 'Could not add to wordbook. Try again.',
        'lookup.phonetic': 'Phonetic',
        'lookup.pos': 'Part of speech',
        'lookup.meaning': 'Meaning',
        'lookup.example': 'Example',
        'lookup.exampleZh': 'Example translation',
        'lookup.mnemonic': 'Mnemonic',
        'wordbook.title': 'Wordbook',
        'wordbook.loading': 'Loading wordbook…',
        'wordbook.empty': 'Your wordbook is empty. Double-click an English word while reading to look it up and save it.',
        'wordbook.error': 'Could not load the wordbook. Try again.',
        'wordbook.retry': 'Retry',
        'wordbook.delete': 'Delete',
        'wordbook.deleting': 'Deleting…',
        'wordbook.deleteFailed': 'Could not delete. Try again.',
        'wordbook.stats': '{total} words · {due} due · {fresh} new',
        'wordbook.exportAnki': 'Export Anki',
        'wordbook.exportCsv': 'Export CSV',
        'review.title': 'Review',
        'review.loading': 'Loading due cards…',
        'review.empty': 'No cards are due right now. Come back later.',
        'review.done': 'Review round complete',
        'review.doneSub': 'Due words have been scheduled by memory strength.',
        'review.error': 'Action failed. Try again.',
        'review.gradeFailed': 'Grading failed. Try again.',
        'review.loadFailed': 'Could not load the review queue. Try again.',
        'review.retry': 'Retry',
        'review.show': 'Show answer',
        'review.grade.1': 'Again',
        'review.grade.2': 'Hard',
        'review.grade.3': 'Good',
        'review.grade.4': 'Easy',
        'review.promptNeutral': 'Do you remember what this word means?',
        'review.progress': 'Card {index} of {total}',
        'review.speak': 'Pronounce',
        'review.stats': '{due} due · {fresh} new · {total} total',
        'review.finishedCount': 'Completed {count} cards this round',
        'immersive.enter': 'Immersive reading',
        'immersive.exit': 'Exit immersive',
        'immersive.unavailable': 'Full-screen reading is not available here',
        'appearance.title': 'Appearance',
        'appearance.button': 'Appearance',
        'appearance.hint': 'Background, text size and paragraph spacing',
        'appearance.background': 'Background',
        'appearance.fontSize': 'Text size',
        'appearance.paragraphSpacing': 'Paragraph spacing',
        'appearance.smaller': 'Smaller',
        'appearance.larger': 'Larger',
        'appearance.paper': 'Paper',
        'appearance.white': 'White',
        'appearance.night': 'Night',
        'appearance.green': 'Green',
        'appearance.fontXs': 'Tiny',
        'appearance.fontS': 'Small',
        'appearance.fontM': 'Standard',
        'appearance.fontL': 'Large',
        'appearance.fontXl': 'Extra large',
        'appearance.gapXs': 'Tight',
        'appearance.gapS': 'Snug',
        'appearance.gapM': 'Standard',
        'appearance.gapL': 'Loose',
        'appearance.gapXl': 'Wide',
        'reader.actions': 'Reading actions',
        'job.translateTitle': 'In-panel translation',
        'job.illustrateTitle': 'Illustrated edition',
        'job.stage.queued': 'Queued',
        'job.stage.init': 'Starting',
        'job.stage.translating': 'Translating',
        'job.stage.publishing': 'Publishing',
        'job.stage.planning': 'Planning illustrations',
        'job.stage.figures': 'Drawing illustrations',
        'job.stage.assembling': 'Assembling',
        'job.stage.done': 'Done',
        'job.stage.error': 'Failed',
        'job.stage.cancelled': 'Cancelled',
        'job.translateDone': 'Translation ready. Switch to Bilingual or Chinese to read it.',
        'job.illustrateDone': 'Illustrated edition ready.',
        'job.failed': 'The task failed. Try again.',
        'job.cancelled': 'Cancelled',
        'job.cancel': 'Cancel',
        'job.dismiss': 'Dismiss',
        'job.retry': 'Retry',
        'job.starting': 'Starting…',
        'job.startFailed': 'Could not start the task. Try again.',
        'job.notFound': 'The task no longer exists.',
        'job.pollFailed': 'Could not read task progress. Try again.',
        'job.cancelFailed': 'Could not cancel the task. Try again.',
      },
    }

    // ------------------------------------------------------------ 阅读外观偏好
    const THEME_VALUES = ['paper', 'white', 'night', 'green']
    const FONT_SCALE_STEPS = [0.85, 0.92, 1, 1.1, 1.22]
    const PARAGRAPH_GAP_STEPS = [0.55, 0.8, 1.05, 1.35, 1.7]
    const FONT_LABEL_KEYS = [
      'appearance.fontXs', 'appearance.fontS', 'appearance.fontM', 'appearance.fontL', 'appearance.fontXl',
    ]
    const GAP_LABEL_KEYS = [
      'appearance.gapXs', 'appearance.gapS', 'appearance.gapM', 'appearance.gapL', 'appearance.gapXl',
    ]
    const STANDARD_STEP = 2
    const readStorage = (key) => {
      try {
        if (typeof window === 'undefined' || !window.localStorage) return ''
        return String(window.localStorage.getItem(key) ?? '')
      } catch { return '' }
    }
    const writeStorage = (key, value) => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(key, String(value))
      } catch { /* 隐私模式或存储被禁用时只影响记忆，不影响阅读 */ }
    }
    // Keep reading state separate from inferred note completion. No book text,
    // generated content or model responses belong in browser storage.
    function readingHistory(book, onWarning) {
      const key = 'readkit.reading.v1.' + (book.readingKey || encodeURIComponent(book.id))
      let saved
      try { saved = JSON.parse(readStorage(key)) } catch { /* first visit */ }
      const durable = Boolean(book.readingKey && book.reading !== undefined)
      let base = book.reading?.updated ?? 0
      // An unsent cache is relevant only to the same on-disk revision.
      if (durable && (base || saved?.pending !== undefined) && saved?.pending !== base) saved = book.reading
      const valid = n => Number.isInteger(n) && n >= 1 && n <= book.chapters
      const completed = new Set(Array.isArray(saved?.completed) ? saved.completed.filter(valid) : [])
      const positions = Object.create(null)
      for (const [n, pos] of Object.entries(saved?.positions || {})) {
        if (valid(Number(n)) && Number.isFinite(pos?.ratio) && pos.ratio >= 0 && pos.ratio <= 1) {
          positions[n] = pos
        }
      }
      const state = {
        completed, positions,
        last: valid(saved?.last) ? saved.last : null,
        updated: Number.isFinite(saved?.updated) ? saved.updated : 0,
        title: typeof saved?.title === 'string' ? saved.title : '',
        mode: READING_MODES.includes(saved?.mode) ? saved.mode : 'original',
        level: STUDY_LEVELS.includes(saved?.level) ? saved.level : 'B1',
        ratio: Number.isInteger(saved?.ratio) && saved.ratio >= 5 && saved.ratio <= 30 ? saved.ratio : 12,
      }
      let timer, pending, running = false, forgotten = false, conflict = false
      let previous = ''
      function cache(snapshot) {
        writeStorage(key, JSON.stringify(durable ? { ...snapshot, pending: base } : snapshot))
      }
      async function persist() {
        if (running || forgotten || conflict || !pending) return
        running = true
        const snapshot = pending
        pending = null
        try {
          const body = JSON.stringify({ id: book.id, readingKey: book.readingKey, base, state: snapshot })
          const response = await fetch('/readkit/api/reading', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body,
            keepalive: body.length < 60000,
          })
          if (forgotten) return
          if (response.status === 409) {
            conflict = true
            onWarning('reading.conflict')
            return
          }
          const result = await response.json()
          if (!response.ok || !result.ok || result.updated !== snapshot.updated) throw new Error('save')
          base = result.updated
          if (pending) cache(pending)
          onWarning('')
        } catch {
          if (!forgotten) {
            previous = ''
            onWarning('reading.saveFailed')
          }
        } finally {
          running = false
          if (pending) void persist()
        }
      }
      function flush() {
        clearTimeout(timer)
        if (forgotten || !state.last) return
        const serialized = JSON.stringify({ ...state, completed: [...completed] })
        if (serialized === previous) return
        state.updated = Math.max(Date.now(), state.updated + 1, base + 1)
        const snapshot = JSON.parse(serialized)
        snapshot.updated = state.updated
        previous = JSON.stringify(snapshot)
        cache(snapshot)
        if (durable) {
          pending = snapshot
          void persist()
        }
      }
      function record(no, title, position) {
        if (!valid(no)) return
        state.last = no
        state.title = title
        // A second change can occur before the previous DSH write completes.
        state.updated = Math.max(state.updated, Date.now())
        if (position) positions[no] = position
        clearTimeout(timer)
        timer = setTimeout(flush, 250)
      }
      function forget() {
        forgotten = true
        clearTimeout(timer)
        try { window.localStorage.removeItem(key) } catch { /* storage disabled */ }
      }
      return { state, record, flush, forget, sessions: new Map() }
    }

    // Find the first visible paragraph in logarithmic time, including bilingual pairs.
    function readingPosition(el, mode) {
      const max = el.scrollHeight - el.clientHeight
      const ratio = max > 4 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 0
      const result = { ratio, mode }
      if (ratio === 0 || ratio === 1) return result
      const blocks = el.querySelector('.rk-prose')?.children
      if (!blocks?.length) return result
      const top = el.getBoundingClientRect().top
      let low = 0
      let high = blocks.length
      while (low < high) {
        const middle = Math.floor((low + high) / 2)
        if (blocks[middle].getBoundingClientRect().bottom <= top) low = middle + 1
        else high = middle
      }
      const rect = blocks[low]?.getBoundingClientRect()
      // A paragraph aligned with scrollIntoView can start a fraction of a
      // pixel below the viewport. Preserve gaps instead of losing the anchor.
      if (rect?.height > 0 && rect.top - top <= 100) {
        result.block = low
        result.gap = Math.max(0, rect.top - top)
        result.fraction = Math.max(0, (top - rect.top) / rect.height)
      }
      return result
    }

    function restoreReadingPosition(el, saved, mode) {
      if (saved?.mode === mode && Number.isInteger(saved.block) && saved.block >= 0
          && saved.fraction >= 0 && saved.fraction <= 1) {
        const rect = el.querySelector('.rk-prose')?.children[saved.block]?.getBoundingClientRect()
        if (rect?.height > 0) {
          const gap = Number.isFinite(saved.gap) ? Math.max(0, Math.min(100, saved.gap)) : 0
          el.scrollTop += rect.top - el.getBoundingClientRect().top + saved.fraction * rect.height - gap
          return
        }
      }
      el.scrollTop = (saved?.ratio || 0) * Math.max(0, el.scrollHeight - el.clientHeight)
    }

    const storedTheme = () => {
      const value = readStorage('readkit.theme')
      return THEME_VALUES.includes(value) ? value : ''
    }
    const storedStep = (key, steps) => {
      const raw = readStorage(key)
      if (!raw) return STANDARD_STEP
      const value = Number(raw)
      if (!Number.isFinite(value)) return STANDARD_STEP
      let best = STANDARD_STEP
      let distance = Number.POSITIVE_INFINITY
      steps.forEach((step, index) => {
        const next = Math.abs(step - value)
        if (next < distance) { best = index; distance = next }
      })
      return best
    }
    const hostIsDark = () => {
      try {
        return typeof document !== 'undefined' && Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'))
      } catch { return false }
    }
    const useHostDark = () => {
      const [dark, setDark] = useState(hostIsDark)
      useEffect(() => {
        if (typeof document === 'undefined' || !document.body) return undefined
        const sync = () => setDark(hostIsDark())
        sync()
        let observer = null
        try {
          observer = new MutationObserver(sync)
          observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        } catch { observer = null }
        return () => { if (observer) observer.disconnect() }
      }, [])
      return dark
    }

    // ------------------------------------------------------------ 视觉系统（scoped .rk-*）
    // 阅读面与整个面板共用同一套主题变量：默认纸黄，另有白色、夜间、绿色；DSH 外壳也由
    // 主题里覆盖的 --dsw-alias-* 驱动。全部内联，无外部资源。
    const CSS_TEXT = `
.rk-root{
  --rk-accent:#8a2e2a;
  --rk-accent-soft:rgba(138,46,42,.10);
  --rk-accent-line:rgba(138,46,42,.38);
  --rk-paper:#f4ecda;
  --rk-paper-2:#fbf6ea;
  --rk-paper-ink:#1f261f;
  --rk-paper-ink-2:#4a4b3f;
  --rk-paper-ink-3:#6a5d49;
  --rk-rule:#c8b58e;
  --rk-rule-soft:rgba(120,94,52,.22);
  --rk-gold:#a9853f;
  --rk-navy:#22384d;
  --rk-mark-bg:rgba(169,133,63,.16);
  --rk-hit-bg:rgba(226,170,60,.38);
  --rk-selection:rgba(169,133,63,.32);
  --rk-paper-fade:rgba(255,255,255,.35);
  --rk-overlay:rgba(38,28,16,.34);
  --dsw-alias-bg-base:#f1e6d1;
  --dsw-alias-label-primary:#2a2418;
  --dsw-alias-label-secondary:#4d4332;
  --dsw-alias-label-tertiary:#6a5d49;
  --dsw-alias-border-l1:rgba(96,76,44,.16);
  --dsw-alias-border-l2:rgba(96,76,44,.26);
  --dsw-alias-border-l3:rgba(96,76,44,.34);
  --dsw-alias-interactive-bg-hover:rgba(96,76,44,.09);
  --dsw-alias-interactive-bg-active:rgba(96,76,44,.15);
  --dsw-alias-interactive-bg-hover-danger:rgba(180,50,40,.08);
  --dsw-alias-state-error-primary:#9d2a22;
  --dsw-alias-state-warn-label:#8d5a17;
  --dsw-alias-state-warn-bg:rgba(169,133,63,.16);
  --rk-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",Georgia,"Times New Roman",serif;
  --rk-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;
  position:relative;
  display:flex;flex-direction:column;
  height:100%;min-height:0;min-width:0;max-width:100%;overflow:hidden;
  container-type:inline-size;container-name:rk;
  color:var(--dsw-alias-label-primary,#1a1a1a);
  background:var(--dsw-alias-bg-base,#fff);
  color-scheme:light;
  font-family:var(--rk-sans);
  font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.55;
  -webkit-font-smoothing:antialiased;
}
.rk-root[data-readkit-theme="white"]{
  --rk-paper:#ffffff;
  --rk-paper-2:#f7f7f4;
  --rk-paper-ink:#1c1c1c;
  --rk-paper-ink-2:#4a4a4a;
  --rk-paper-ink-3:#6b6b6b;
  --rk-rule:#d4d4d0;
  --rk-rule-soft:rgba(0,0,0,.10);
  --rk-gold:#9b7a3e;
  --rk-navy:#22384d;
  --rk-mark-bg:rgba(155,122,62,.14);
  --rk-hit-bg:rgba(226,170,60,.32);
  --rk-selection:rgba(155,122,62,.24);
  --rk-paper-fade:rgba(255,255,255,.35);
  --rk-overlay:rgba(15,15,15,.34);
  --dsw-alias-bg-base:#ffffff;
  --dsw-alias-label-primary:#1c1c1c;
  --dsw-alias-label-secondary:#4a4a4a;
  --dsw-alias-label-tertiary:#6b6b6b;
  --dsw-alias-border-l1:rgba(0,0,0,.08);
  --dsw-alias-border-l2:rgba(0,0,0,.14);
  --dsw-alias-border-l3:rgba(0,0,0,.22);
  --dsw-alias-interactive-bg-hover:rgba(0,0,0,.06);
  --dsw-alias-interactive-bg-active:rgba(0,0,0,.10);
  --dsw-alias-interactive-bg-hover-danger:rgba(236,19,19,.06);
  --dsw-alias-state-error-primary:#c62f26;
  --dsw-alias-state-warn-label:#a86212;
  --dsw-alias-state-warn-bg:rgba(226,170,60,.16);
}
.rk-root[data-readkit-theme="green"]{
  --rk-accent:#2f5f46;
  --rk-accent-soft:rgba(47,95,70,.12);
  --rk-accent-line:rgba(47,95,70,.40);
  --rk-paper:#d9ead6;
  --rk-paper-2:#e6f1e3;
  --rk-paper-ink:#1d3126;
  --rk-paper-ink-2:#3b5444;
  --rk-paper-ink-3:#4b6353;
  --rk-rule:#9cba9f;
  --rk-rule-soft:rgba(45,90,65,.18);
  --rk-gold:#7b7a3c;
  --rk-navy:#29495a;
  --rk-mark-bg:rgba(123,122,60,.18);
  --rk-hit-bg:rgba(204,160,70,.32);
  --rk-selection:rgba(123,122,60,.28);
  --rk-paper-fade:rgba(255,255,255,.18);
  --rk-overlay:rgba(20,40,25,.38);
  --dsw-alias-bg-base:#d6e7d3;
  --dsw-alias-label-primary:#1a2f23;
  --dsw-alias-label-secondary:#334b3c;
  --dsw-alias-label-tertiary:#4b6353;
  --dsw-alias-border-l1:rgba(35,74,50,.14);
  --dsw-alias-border-l2:rgba(35,74,50,.24);
  --dsw-alias-border-l3:rgba(35,74,50,.34);
  --dsw-alias-interactive-bg-hover:rgba(35,74,50,.08);
  --dsw-alias-interactive-bg-active:rgba(35,74,50,.14);
  --dsw-alias-interactive-bg-hover-danger:rgba(160,40,30,.08);
  --dsw-alias-state-error-primary:#9f2d24;
  --dsw-alias-state-warn-label:#7e5316;
  --dsw-alias-state-warn-bg:rgba(190,150,70,.16);
}
.rk-root[data-readkit-theme="night"]{
  --rk-accent:#d79a90;
  --rk-accent-soft:rgba(215,154,144,.12);
  --rk-accent-line:rgba(215,154,144,.42);
  --rk-paper:#1d1b17;
  --rk-paper-2:#221f1a;
  --rk-paper-ink:#e9e0cd;
  --rk-paper-ink-2:#c9bfa9;
  --rk-paper-ink-3:#9e9481;
  --rk-rule:#544a3a;
  --rk-rule-soft:rgba(200,181,142,.18);
  --rk-gold:#c5a46b;
  --rk-navy:#9ab2c8;
  --rk-mark-bg:rgba(197,164,107,.16);
  --rk-hit-bg:rgba(201,160,86,.32);
  --rk-selection:rgba(197,164,107,.30);
  --rk-paper-fade:rgba(255,255,255,.035);
  --rk-overlay:rgba(0,0,0,.55);
  --dsw-alias-bg-base:#1a1713;
  --dsw-alias-label-primary:#e9e0cd;
  --dsw-alias-label-secondary:#c9bfa9;
  --dsw-alias-label-tertiary:#9e9481;
  --dsw-alias-border-l1:rgba(233,224,205,.12);
  --dsw-alias-border-l2:rgba(233,224,205,.20);
  --dsw-alias-border-l3:rgba(233,224,205,.30);
  --dsw-alias-interactive-bg-hover:rgba(255,255,255,.07);
  --dsw-alias-interactive-bg-active:rgba(255,255,255,.12);
  --dsw-alias-interactive-bg-hover-danger:rgba(235,105,95,.12);
  --dsw-alias-state-error-primary:#ef9a90;
  --dsw-alias-state-warn-label:#d6b27c;
  --dsw-alias-state-warn-bg:rgba(197,164,107,.14);
  color-scheme:dark;
}
.rk-root[data-readkit-theme="night"] .rk-btn-primary,
.rk-root[data-readkit-theme="night"] .rk-btn-primary:hover:not(:disabled){color:#1b1713}
.rk-root *,.rk-root *::before,.rk-root *::after{box-sizing:border-box}
.rk-root :where(button,input,select,textarea){font:inherit;color:inherit}
.rk-root :where(button){cursor:pointer;background:none;border:0;padding:0;margin:0}
.rk-root :where(button):disabled{cursor:not-allowed}
.rk-root :where(a){color:inherit}
.rk-root :focus-visible{outline:2px solid var(--rk-accent);outline-offset:2px}
.rk-root [hidden]{display:none !important}
.rk-icon{display:inline-block;flex:0 0 auto;vertical-align:middle}
.rk-view{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column}
.rk-scroll{flex:1 1 auto;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3,rgba(0,0,0,.16)) transparent}
.rk-scroll::-webkit-scrollbar,.rk-ask-messages::-webkit-scrollbar,.rk-lookup::-webkit-scrollbar{width:8px;height:8px}
.rk-scroll::-webkit-scrollbar-thumb,.rk-ask-messages::-webkit-scrollbar-thumb,.rk-lookup::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3,rgba(0,0,0,.16));border-radius:4px}
.rk-scroll::-webkit-scrollbar-track,.rk-ask-messages::-webkit-scrollbar-track,.rk-lookup::-webkit-scrollbar-track{background:transparent}
.rk-paper{background-color:var(--rk-paper);color:var(--rk-paper-ink);background-image:linear-gradient(180deg,var(--rk-paper-fade) 0,rgba(255,255,255,0) 260px)}
.rk-paper ::selection,.rk-paper::selection{background:var(--rk-selection)}
.rk-paper .rk-scroll{scrollbar-color:var(--rk-rule) transparent}
.rk-paper .rk-scroll::-webkit-scrollbar-thumb{background:var(--rk-rule)}

.rk-bar{position:relative;display:flex;align-items:center;gap:6px;min-height:38px;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto;min-width:0}
.rk-bar-wrap{flex-wrap:wrap;row-gap:4px}
.rk-bar-context{flex:1 1 auto;min-width:0;display:flex;align-items:baseline;gap:8px;overflow:hidden;padding:0 2px}
.rk-bar-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-bar-meta{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
.rk-shelf-title{font-family:var(--rk-serif);font-size:17px;font-weight:700;letter-spacing:.04em;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-bar-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto;flex-wrap:wrap;justify-content:flex-end}

.rk-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:0 0 auto;min-width:0;padding:4px 8px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-family:var(--rk-sans);font-size:12px;line-height:1.35;white-space:nowrap;cursor:pointer;text-decoration:none}
.rk-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,rgba(0,0,0,.1))}
.rk-btn:disabled{opacity:.42}
.rk-btn-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-btn-outline{border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.rk-btn-accent{color:var(--rk-accent);border-color:var(--rk-accent-line)}
.rk-btn-accent:hover:not(:disabled){background:var(--rk-accent-soft);color:var(--rk-accent)}
.rk-btn-primary{background:var(--rk-accent);border-color:var(--rk-accent);color:#fff}
.rk-btn-primary:hover:not(:disabled){background:var(--rk-accent);color:#fff;filter:brightness(1.07)}
.rk-btn.rk-btn-danger-ghost{color:var(--dsw-alias-state-error-primary,#d33)}
.rk-btn.rk-btn-danger-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33)}
.rk-iconbtn{padding:4px;min-width:26px;min-height:26px}
.rk-back .rk-btn-label{max-width:7em}
.rk-paper .rk-btn{color:var(--rk-paper-ink-2)}
.rk-paper .rk-btn:hover:not(:disabled){background:var(--rk-rule-soft);color:var(--rk-paper-ink)}
.rk-paper .rk-btn-accent{color:var(--rk-accent)}
.rk-paper .rk-btn-accent:hover:not(:disabled){background:var(--rk-accent-soft);color:var(--rk-accent)}
.rk-paper .rk-btn-outline{border-color:var(--rk-rule-soft)}
.rk-paper .rk-btn:disabled{opacity:.45}

.rk-theme-wrap{flex:0 0 auto;display:flex;align-items:center}
.rk-theme-pop{position:absolute;right:8px;top:calc(100% + 4px);z-index:30;width:min(248px,calc(100% - 16px));display:flex;flex-direction:column;gap:10px;padding:10px 12px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:10px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);box-shadow:0 10px 28px rgba(0,0,0,.20);text-align:left}
.rk-theme-section{display:flex;flex-direction:column;gap:6px;min-width:0}
.rk-theme-title{font-size:11px;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-theme-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.rk-theme-option{display:flex;align-items:center;gap:6px;min-width:0;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.3;text-align:left}
.rk-theme-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-theme-option[aria-checked="true"]{border-color:var(--rk-accent);background:var(--rk-accent-soft);color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-theme-dot{flex:0 0 auto;width:13px;height:13px;border-radius:50%;border:1px solid rgba(0,0,0,.18);box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
.rk-theme-dot-paper{background:#f4ecda}
.rk-theme-dot-white{background:#ffffff}
.rk-theme-dot-night{background:#1d1b17}
.rk-theme-dot-green{background:#d9ead6}
.rk-theme-option .rk-theme-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-step-row{display:flex;align-items:center;gap:6px}
.rk-step-btn{display:inline-flex;align-items:center;justify-content:center;width:27px;height:27px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:7px;color:var(--dsw-alias-label-secondary,#555)}
.rk-step-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-step-btn:disabled{opacity:.38}
.rk-step-value{flex:1 1 auto;text-align:center;font-size:12px;color:var(--dsw-alias-label-primary,#1a1a1a);font-variant-numeric:tabular-nums}

.rk-input,.rk-textarea{width:100%;min-width:0;padding:5px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);font-family:var(--rk-sans);font-size:12.5px;line-height:1.5}
.rk-input::placeholder,.rk-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-input:focus,.rk-textarea:focus{border-color:var(--rk-accent-line);box-shadow:0 0 0 2px var(--rk-accent-soft);outline:none}
.rk-textarea{resize:vertical;min-height:54px;max-height:160px}

.rk-ui-page{width:100%;max-width:720px;margin:0 auto;padding:14px 14px 28px;min-width:0}
.rk-status{padding:6px 0 2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-note{padding:12px 2px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12.5px;line-height:1.7}
.rk-error{padding:8px 10px;margin:6px 0;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-warning{padding:6px 0;color:var(--dsw-alias-state-warn-label,#c7771e);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.rk-messages{flex:0 0 auto;padding:0 10px}
.rk-empty{padding:22px 4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:13px;line-height:1.7}
.rk-section-head{display:flex;align-items:baseline;gap:8px;padding:12px 2px 4px}
.rk-section-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#555)}
.rk-section-meta{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;font-variant-numeric:tabular-nums}

.rk-search-row{display:flex;align-items:center;gap:6px;padding:2px 0 10px;min-width:0}
.rk-search-wrap{position:relative;flex:1 1 auto;min-width:0}
.rk-search-icon{position:absolute;left:8px;top:50%;transform:translateY(-50%);display:flex;color:var(--dsw-alias-label-tertiary,#8a8a8a);pointer-events:none}
.rk-search-input{padding-left:28px}

.rk-resume{display:flex;flex-direction:column;align-items:stretch;width:100%;gap:6px;text-align:left;padding:14px 16px;margin:0 0 16px;border-radius:10px;border:1px solid color-mix(in srgb,var(--rk-accent) 25%,transparent);background:color-mix(in srgb,var(--rk-accent) 6%,transparent);color:inherit}
.rk-resume:hover{background:color-mix(in srgb,var(--rk-accent) 10%,transparent)}
.rk-resume .rk-book-title{font-size:18px;color:inherit;flex:auto}
.rk-resume-label{display:flex;justify-content:space-between;font-size:12px;font-weight:600;color:var(--rk-accent)}
.rk-resume-sub{font-size:12px;line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-resume .rk-book-progress{height:3px;margin-top:4px}
.rk-book-stats{display:flex;gap:4px 12px;flex-wrap:wrap}
.rk-book-list{margin-top:2px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-book-row{display:flex;align-items:flex-start;gap:4px;padding:10px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-book-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px;align-items:stretch;text-align:left;padding:2px 5px;border-radius:7px}
.rk-book-main:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-book-line{display:flex;align-items:baseline;gap:8px;min-width:0}
.rk-book-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rk-serif);font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-book-meta{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11.5px;white-space:nowrap}
.rk-book-progress{display:block;height:2px;border-radius:2px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow:hidden}
.rk-progress-fill{display:block;height:100%;border-radius:2px;background:var(--rk-accent)}

.rk-row{display:flex;align-items:flex-start;gap:9px;width:100%;padding:8px 6px;border:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:none;text-align:left}
.rk-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-row-current{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-row-no{flex:0 0 auto;min-width:22px;padding-top:2px;font-size:11px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-variant-numeric:tabular-nums;text-align:right}
.rk-row-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.rk-row-title{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#1a1a1a);overflow-wrap:anywhere}
.rk-row-sub{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#8a8a8a);overflow-wrap:anywhere}
.rk-row-flags{flex:0 0 auto;display:flex;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);padding-top:2px}
.rk-chapter-mark{flex:0 0 auto;display:flex;align-items:center;justify-content:center;width:16px;height:16px;margin-top:2px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-chapter-mark-read{color:var(--rk-accent)}
.rk-chapter-sub{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}
.rk-bookmarks{border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));padding-bottom:4px;margin-bottom:4px}
.rk-result{display:block;width:100%;padding:8px 6px;border:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:none;text-align:left}
.rk-result:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-result-head{display:flex;align-items:baseline;gap:8px;min-width:0}
.rk-result-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-result-context{margin-top:2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.rk-result mark{background:var(--dsw-alias-state-warn-bg,rgba(255,208,0,.35));color:inherit;border-radius:2px;padding:0 1px}

.rk-reader{position:relative}
.rk-rail{display:flex;flex-wrap:wrap;align-items:stretch;gap:0 8px;padding:0 8px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto;min-width:0}
.rk-rail::-webkit-scrollbar{display:none}
.rk-mode-group{display:flex;align-items:stretch;flex:0 0 auto}
.rk-mode-group+.rk-mode-group{box-shadow:-1px 0 var(--dsw-alias-border-l1,rgba(0,0,0,.12))}
@container rk (max-width:560px){
  .rk-mode-group{flex:1 0 auto;justify-content:space-evenly}
  .rk-mode-group+.rk-mode-group{box-shadow:none}
}
.rk-mode{flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;padding:7px 8px 5px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#555);font-family:var(--rk-sans);font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer}
.rk-mode:hover:not(:disabled){color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-mode[aria-pressed="true"]{color:var(--rk-accent);border-bottom-color:var(--rk-accent);font-weight:600}
.rk-mode:disabled{opacity:.4}

.rk-page{width:100%;max-width:800px;margin:0 auto;padding:30px 18px 44px;padding:clamp(24px,4.2cqw,46px) clamp(16px,4.4cqw,46px) 44px;min-width:0}
.rk-opener{padding:0 0 14px;margin:0 0 20px;border-bottom:1px solid var(--rk-rule-soft)}
.rk-opener-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin-bottom:8px;font-family:var(--rk-sans);font-size:11.5px;line-height:1.6;color:var(--rk-paper-ink-3);letter-spacing:.02em}
.rk-chapter-no{color:var(--rk-accent);font-weight:600;letter-spacing:.08em}
.rk-opener-title{margin:0;font-family:var(--rk-serif);font-size:27px;font-size:clamp(23px,3.4cqw + 10px,32px);line-height:1.35;font-weight:700;letter-spacing:.03em;color:var(--rk-paper-ink);overflow-wrap:break-word;text-wrap:balance}
.rk-prose{font-family:var(--rk-serif);font-size:calc(var(--rk-prose-base,18px) * var(--rk-font-scale,1));line-height:1.95;letter-spacing:.012em;color:var(--rk-paper-ink);min-width:0;overflow-wrap:break-word}
.rk-prose p{margin:0 0 var(--rk-para-gap,1.05em);text-align:justify;text-justify:inter-ideograph;overflow-wrap:break-word}
.rk-prose p:last-child{margin-bottom:0}
.rk-prose mark,[data-readkit-hit]{background:var(--rk-hit-bg);color:inherit;border-radius:2px;padding:0 1px}
.rk-zh-only{min-width:0}
.rk-zh-title{margin:0 0 .6em;font-size:1.18em;line-height:1.4;font-weight:700;letter-spacing:.03em;text-align:left;font-family:var(--rk-serif);color:var(--rk-paper-ink)}
.rk-parallel{display:flex;flex-direction:column;min-width:0}
.rk-pair{display:grid;grid-template-columns:minmax(0,1fr);gap:.5em;padding:1.2em 0;border-bottom:1px solid var(--rk-rule-soft);min-width:0}
.rk-pair:first-child{padding-top:0}
.rk-pair:last-child{border-bottom:0;padding-bottom:0}
.rk-pair-col{min-width:0;white-space:pre-wrap;overflow-wrap:break-word}
.rk-pair-zh{color:var(--rk-paper-ink-2)}

.rk-study{min-width:0}
.rk-study-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin-bottom:10px}
.rk-study-title{font-family:var(--rk-sans);font-size:12px;font-weight:600;color:var(--rk-paper-ink-2);letter-spacing:.04em}
.rk-study-tools{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;padding-bottom:12px;margin-bottom:14px;border-bottom:1px solid var(--rk-rule-soft);font-family:var(--rk-sans);font-size:12px;color:var(--rk-paper-ink-2)}
.rk-field{display:inline-flex;align-items:center;gap:5px;min-width:0}
.rk-field-label{font-size:11.5px;color:var(--rk-paper-ink-3)}
.rk-select,.rk-num{border:1px solid var(--rk-rule-soft);border-radius:6px;background:transparent;color:var(--rk-paper-ink);font-family:var(--rk-sans);font-size:12px;line-height:1.4;padding:2px 5px;min-width:0}
.rk-num{width:56px}
.rk-range{width:84px;margin:0;accent-color:var(--rk-accent);vertical-align:middle}
.rk-select:disabled,.rk-num:disabled,.rk-range:disabled{opacity:.5}
.rk-study-hint{font-family:var(--rk-sans);font-size:11.5px;line-height:1.65;color:var(--rk-paper-ink-3);margin:0 0 10px}
.rk-study-meta{font-family:var(--rk-sans);font-size:11.5px;line-height:1.6;color:var(--rk-paper-ink-3);margin:0 0 12px;overflow-wrap:anywhere}
.rk-study-meta strong{color:var(--rk-paper-ink-2);font-weight:600}
.rk-study-body{min-width:0}
.rk-mark{display:inline;margin:0;padding:0 1px;border:0;border-bottom:1px dashed var(--rk-accent-line);border-radius:2px;background:var(--rk-mark-bg);color:var(--rk-paper-ink);font:inherit;line-height:inherit;letter-spacing:inherit;text-align:left;cursor:pointer;box-decoration-break:clone;-webkit-box-decoration-break:clone;overflow-wrap:break-word}
.rk-mark:hover{background:var(--rk-accent-soft);color:var(--rk-paper-ink)}

.rk-paper-note{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:0 0 14px;padding:8px 0;border-top:1px solid var(--rk-rule-soft);border-bottom:1px solid var(--rk-rule-soft);font-family:var(--rk-sans);font-size:12px;line-height:1.6;color:var(--rk-paper-ink-2);overflow-wrap:anywhere}
.rk-paper-note-warn{color:var(--rk-accent)}
.rk-cta{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:10px 0;margin:0 0 16px;border-top:1px solid var(--rk-rule-soft);border-bottom:1px solid var(--rk-rule-soft)}
.rk-cta-text{flex:1 1 180px;min-width:0;font-family:var(--rk-sans);font-size:12px;line-height:1.65;color:var(--rk-paper-ink-2);overflow-wrap:anywhere}

.rk-endnav{display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:30px;padding:20px 0 4px;border-top:1px solid var(--rk-rule-soft);font-family:var(--rk-sans)}
.rk-end-label{font-size:11.5px;letter-spacing:.18em;color:var(--rk-paper-ink-3);padding-left:.18em}
.rk-end-buttons{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}
.rk-end-pos{font-size:11.5px;color:var(--rk-paper-ink-3);font-variant-numeric:tabular-nums}
.rk-reader-empty{padding:36px 2px;text-align:center;font-family:var(--rk-sans);font-size:12.5px;color:var(--rk-paper-ink-3)}

.rk-job{flex:0 0 auto;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);font-size:12px}
.rk-job-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}
.rk-job-title{font-weight:600;color:var(--dsw-alias-label-secondary,#555)}
.rk-job-status{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary,#555);overflow-wrap:anywhere}
.rk-job-actions{display:flex;align-items:center;gap:2px;flex:0 0 auto}
.rk-job-bar{height:2px;margin-top:6px;border-radius:2px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow:hidden}
.rk-job-fill{height:100%;border-radius:2px;background:var(--rk-accent);transition:width .2s ease}
.rk-job-error{margin-top:5px;color:var(--dsw-alias-state-error-primary,#d33);line-height:1.55;overflow-wrap:anywhere}

.rk-actions{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));background:var(--dsw-alias-bg-base,#fff);flex:0 0 auto}
.rk-actions .rk-btn{font-size:12px;padding:5px 9px}
.rk-actions-spacer{flex:1 1 auto}
.rk-root[data-readkit-immersive-state="on"] .rk-nonimmersive{display:none !important}
.rk-root[data-readkit-immersive-state="on"] .rk-page{padding-top:38px}

.rk-lookup{position:absolute;right:10px;bottom:10px;z-index:20;width:min(340px,calc(100% - 20px));max-height:60%;overflow-y:auto;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:10px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);box-shadow:0 8px 24px rgba(0,0,0,.16);font-size:12.5px;line-height:1.55;overflow-wrap:anywhere;scrollbar-width:thin}
.rk-root[data-readkit-immersive-state="on"] .rk-lookup{bottom:10px}
.rk-lookup-head{display:flex;align-items:flex-start;gap:8px}
.rk-lookup-word{flex:1 1 auto;min-width:0;font-family:var(--rk-serif);font-size:17px;font-weight:700;line-height:1.3;overflow-wrap:anywhere}
.rk-lookup-close{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-lookup-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-lookup-row{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;margin-top:2px;color:var(--dsw-alias-label-secondary,#555);font-size:12px}
.rk-lookup-label{margin-top:8px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11px;letter-spacing:.04em}
.rk-lookup-meaning{margin-top:4px;font-weight:500;font-size:13px}
.rk-lookup-example{margin-top:2px;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-lookup-example-zh{margin-top:1px;color:var(--dsw-alias-label-secondary,#555)}
.rk-lookup-mnemonic{margin-top:4px;color:var(--dsw-alias-label-secondary,#555)}
.rk-lookup-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:10px}
.rk-lookup-loading{margin-top:6px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}

.rk-ask-overlay{position:absolute;inset:0;z-index:40;display:flex;align-items:flex-end;justify-content:center;background:var(--rk-overlay,rgba(15,15,15,.34));min-width:0}
.rk-ask-sheet{display:flex;flex-direction:column;width:min(100%,720px);max-height:86%;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-bottom:0;border-radius:14px 14px 0 0;box-shadow:0 -12px 32px rgba(0,0,0,.20);animation:rk-sheet-in .18s cubic-bezier(.2,.7,.2,1);overflow:hidden}
@keyframes rk-sheet-in{from{transform:translateY(16px);opacity:.6}to{transform:none;opacity:1}}
.rk-ask-head{display:flex;align-items:flex-start;gap:8px;padding:10px 12px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));flex:0 0 auto}
.rk-ask-heading{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px}
.rk-ask-title{font-size:13px;font-weight:600}
.rk-ask-scope{font-size:11px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.rk-ask-messages{flex:1 1 auto;min-height:80px;overflow-y:auto;padding:8px 12px 4px;display:flex;flex-direction:column;gap:6px;overscroll-behavior:contain;scrollbar-width:thin}
.rk-ask-empty{padding:14px 2px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px}
.rk-ask-msg{max-width:94%;padding:6px 9px;border-radius:10px;font-size:12.5px;line-height:1.65}
.rk-ask-msg-user{align-self:flex-end;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-ask-msg-assistant{align-self:flex-start;background:transparent;color:var(--dsw-alias-label-primary,#1a1a1a);padding-left:2px}
.rk-ask-role{font-size:10.5px;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#8a8a8a);margin-bottom:1px}
      .rk-ask-text{white-space:pre-wrap;overflow-wrap:anywhere}
      .rk-ask-md{white-space:normal}
      .rk-ask-md p{margin:0 0 7px;white-space:pre-wrap}
      .rk-ask-md>:last-child{margin-bottom:0}
      .rk-ask-md>:first-child{margin-top:0}
      .rk-ask-md h2,.rk-ask-md h3,.rk-ask-md h4{margin:11px 0 4px;font-size:13px;line-height:1.45;font-weight:650;letter-spacing:.01em}
      .rk-ask-md h2{font-size:14px}
      .rk-ask-md ul,.rk-ask-md ol{margin:3px 0 8px;padding-left:20px}
      .rk-ask-md li{margin:2px 0;white-space:pre-wrap}
      .rk-ask-md strong{font-weight:650}
      .rk-ask-md code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;padding:1px 3px;border-radius:3px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
      .rk-ask-md .rk-ask-code{margin:6px 0 8px;padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));overflow-x:auto;white-space:pre}
      .rk-ask-md .rk-ask-code code{background:transparent;padding:0;font-size:11.5px;line-height:1.55}
      .rk-ask-md blockquote{margin:4px 0 8px;padding:2px 0 2px 9px;border-left:2px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));color:var(--dsw-alias-label-secondary,#555)}
      .rk-ask-md hr{margin:9px 0;border:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-ask-note{padding:4px 12px 0;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8a8a8a);flex:0 0 auto}
.rk-ask-error{margin:6px 12px 0;padding:7px 9px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(236,19,19,.06));color:var(--dsw-alias-state-error-primary,#d33);font-size:12px;line-height:1.55;overflow-wrap:anywhere;flex:0 0 auto}
.rk-ask-compose{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:8px 12px 10px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-ask-buttons{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:4px}

.rk-word-item{display:flex;flex-direction:column;gap:4px;padding:10px 2px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}
.rk-word-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;min-width:0;overflow-wrap:anywhere}
.rk-word-en{font-family:var(--rk-serif);font-size:16px;font-weight:700;overflow-wrap:anywhere}
.rk-word-zh{color:var(--dsw-alias-label-secondary,#555);overflow-wrap:anywhere}
.rk-word-example{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;line-height:1.6;overflow-wrap:anywhere}

.rk-review-wrap{width:100%;max-width:600px;margin:0 auto}
.rk-review-meta{padding:2px 0 8px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;font-variant-numeric:tabular-nums}
.rk-review-front{padding:12px 0 6px;font-family:var(--rk-serif);font-size:19px;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary,#1a1a1a)}
.rk-review-back{display:flex;flex-direction:column;gap:4px;margin:10px 0;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));overflow-wrap:anywhere}
.rk-review-word{font-family:var(--rk-serif);font-size:19px;font-weight:700}
.rk-review-zh{color:var(--dsw-alias-label-secondary,#555)}
.rk-review-example{color:var(--dsw-alias-label-secondary,#555);font-size:13px;line-height:1.6}
.rk-review-mnemonic{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px;line-height:1.6}
.rk-review-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:4px 0 10px}
.rk-grade-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:6px}
.rk-grade-btn{flex:0 1 auto;display:inline-flex;align-items:baseline;flex-wrap:wrap;gap:4px;padding:3px 9px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:12px;background:transparent;color:inherit;font-size:12px;cursor:pointer}
.rk-grade-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rk-grade-preview{color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:11px}
.rk-review-done{padding:16px 0;color:var(--dsw-alias-label-secondary,#555);line-height:1.7}
.rk-review-done-sub{margin-top:4px;color:var(--dsw-alias-label-tertiary,#8a8a8a);font-size:12px}

.rk-frame{flex:1 1 auto;display:block;width:100%;min-height:0;border:0;background:var(--rk-paper,#fbf6ea)}

@container rk (max-width:520px){
  .rk-page{padding:22px 17px 36px}
  .rk-prose{--rk-prose-base:17px;line-height:1.9}
  .rk-opener-title{font-size:24px}
  .rk-ui-page{padding:12px 12px 24px}
  .rk-actions{padding:6px 8px}
  .rk-immersive-label{display:none}
  .rk-theme-label{display:none}
  .rk-rail{padding:0 6px}
  .rk-mode{padding:7px 5px 5px;font-size:11.5px}
  .rk-bar{padding:5px 6px;gap:4px}
  .rk-ask-sheet{max-height:90%}
  .rk-lookup{right:8px;bottom:48px;width:calc(100% - 16px);max-height:64%}
}
@container rk (max-width:380px){
  .rk-back .rk-btn-label{display:none}
  .rk-page{padding:20px 15px 32px}
  .rk-prose{--rk-prose-base:16.5px;line-height:1.88}
  .rk-btn{padding:4px 6px}
  .rk-actions .rk-btn{padding:5px 7px}
  .rk-bar-meta{font-size:11px}
}
@container rk (min-width:760px){
  .rk-pair{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1.9em}
}
@container rk (min-width:960px){
  .rk-prose{--rk-prose-base:19px;line-height:1.98}
  .rk-opener-title{font-size:32px}
  .rk-page{padding-top:50px}
}
@media (prefers-reduced-motion: reduce){
  .rk-root *{animation-duration:.001ms !important;animation-iteration-count:1 !important;transition-duration:.001ms !important;scroll-behavior:auto !important}
}
`

    // ------------------------------------------------------------ 小组件
    function BackButton({ label, title, onClick, ...rest }) {
      return h('button', {
        type: 'button',
        className: 'rk-btn rk-back',
        onClick,
        title: title || label,
        'aria-label': title || label,
        ...rest,
      },
        h(Icon, { name: 'chevronLeft' }),
        h('span', { className: 'rk-btn-label' }, label))
    }

    // 阅读外观：四套背景 + 字号/段落间距。弹层挂在顶栏上，避免混入阅读模式。
    function AppearanceMenu({
      t, theme, fontSize, paragraphGap, onSelectTheme, onFontSize, onParagraphGap,
    }) {
      const [open, setOpen] = useState(false)
      const wrapRef = useRef(null)
      const triggerRef = useRef(null)
      const popRef = useRef(null)
      const focusTrigger = () => {
        nextFrame(() => {
          try { triggerRef.current?.focus?.() } catch { /* ignore */ }
        })
      }

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          focusTrigger()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open])

      useEffect(() => {
        if (!open) return
        nextFrame(() => {
          const pop = popRef.current
          if (!pop) return
          const active = pop.querySelector('[aria-checked="true"]') || pop.querySelector('button')
          try { active?.focus?.() } catch { /* ignore */ }
        })
      }, [open])

      const themeChoices = THEME_VALUES.map(value => h('button', {
        key: value,
        type: 'button',
        role: 'radio',
        'aria-checked': theme === value ? 'true' : 'false',
        className: 'rk-theme-option',
        'data-readkit-theme-option': value,
        title: t(`appearance.${value}`),
        onClick: () => {
          if (typeof onSelectTheme === 'function') onSelectTheme(value)
          setOpen(false)
          focusTrigger()
        },
      }, h('span', { className: `rk-theme-dot rk-theme-dot-${value}` }),
        h('span', { className: 'rk-theme-name' }, t(`appearance.${value}`))))

      const fontRow = h('div', { className: 'rk-theme-section' },
        h('div', { className: 'rk-theme-title' }, t('appearance.fontSize')),
        h('div', { className: 'rk-step-row' },
          h('button', {
            type: 'button',
            className: 'rk-step-btn',
            'data-readkit-font-size': 'smaller',
            disabled: fontSize <= 0,
            title: `${t('appearance.fontSize')} · ${t('appearance.smaller')}`,
            'aria-label': `${t('appearance.fontSize')} · ${t('appearance.smaller')}`,
            onClick: () => {
              if (fontSize > 0 && typeof onFontSize === 'function') onFontSize(fontSize - 1)
            },
          }, h(Icon, { name: 'minus', size: 12 })),
          h('span', {
            className: 'rk-step-value',
            'data-readkit-font-size-value': '',
            'aria-live': 'polite',
          }, t(FONT_LABEL_KEYS[fontSize] || FONT_LABEL_KEYS[STANDARD_STEP])),
          h('button', {
            type: 'button',
            className: 'rk-step-btn',
            'data-readkit-font-size': 'larger',
            disabled: fontSize >= FONT_SCALE_STEPS.length - 1,
            title: `${t('appearance.fontSize')} · ${t('appearance.larger')}`,
            'aria-label': `${t('appearance.fontSize')} · ${t('appearance.larger')}`,
            onClick: () => {
              if (fontSize < FONT_SCALE_STEPS.length - 1 && typeof onFontSize === 'function') onFontSize(fontSize + 1)
            },
          }, h(Icon, { name: 'plus', size: 12 }))))

      const gapRow = h('div', { className: 'rk-theme-section' },
        h('div', { className: 'rk-theme-title' }, t('appearance.paragraphSpacing')),
        h('div', { className: 'rk-step-row' },
          h('button', {
            type: 'button',
            className: 'rk-step-btn',
            'data-readkit-paragraph-spacing': 'smaller',
            disabled: paragraphGap <= 0,
            title: `${t('appearance.paragraphSpacing')} · ${t('appearance.smaller')}`,
            'aria-label': `${t('appearance.paragraphSpacing')} · ${t('appearance.smaller')}`,
            onClick: () => {
              if (paragraphGap > 0 && typeof onParagraphGap === 'function') onParagraphGap(paragraphGap - 1)
            },
          }, h(Icon, { name: 'minus', size: 12 })),
          h('span', {
            className: 'rk-step-value',
            'data-readkit-paragraph-spacing-value': '',
            'aria-live': 'polite',
          }, t(GAP_LABEL_KEYS[paragraphGap] || GAP_LABEL_KEYS[STANDARD_STEP])),
          h('button', {
            type: 'button',
            className: 'rk-step-btn',
            'data-readkit-paragraph-spacing': 'larger',
            disabled: paragraphGap >= PARAGRAPH_GAP_STEPS.length - 1,
            title: `${t('appearance.paragraphSpacing')} · ${t('appearance.larger')}`,
            'aria-label': `${t('appearance.paragraphSpacing')} · ${t('appearance.larger')}`,
            onClick: () => {
              if (paragraphGap < PARAGRAPH_GAP_STEPS.length - 1 && typeof onParagraphGap === 'function') {
                onParagraphGap(paragraphGap + 1)
              }
            },
          }, h(Icon, { name: 'plus', size: 12 }))))

      return h('div', { className: 'rk-theme-wrap', ref: wrapRef },
        h('button', {
          type: 'button',
          ref: triggerRef,
          className: 'rk-btn rk-iconbtn',
          'data-readkit-appearance-menu': '',
          'data-readkit-theme-menu': '',
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          'aria-label': `${t('appearance.title')} · ${t('appearance.hint')}`,
          title: `${t('appearance.title')} · ${t('appearance.hint')}`,
          onClick: () => setOpen(value => !value),
        }, h(Icon, { name: 'type' }),
          h('span', { className: 'rk-btn-label rk-theme-label' }, t('appearance.button'))),
        open
          ? h('div', {
              className: 'rk-theme-pop',
              role: 'dialog',
              'aria-label': t('appearance.title'),
              ref: popRef,
              'data-readkit-appearance-popover': '',
              'data-readkit-theme-popover': '',
            },
            h('div', { className: 'rk-theme-section' },
              h('div', { className: 'rk-theme-title' }, t('appearance.background')),
              h('div', {
                className: 'rk-theme-options',
                role: 'radiogroup',
                'aria-label': t('appearance.background'),
              }, themeChoices)),
            fontRow,
            gapRow)
          : null)
    }

    function JobStrip({ t, type, job, onCancel, onDismiss, onRetry }) {
      if (!job) return null
      const running = job.status === 'running' || job.status === 'starting'
      const failed = job.status === 'error'
      const done = job.status === 'done'
      const cancelled = job.status === 'cancelled'
      const stage = job.stage || (done ? 'done' : failed ? 'error' : cancelled ? 'cancelled' : 'queued')
      let statusText = ''
      if (done) statusText = t(type === 'translate' ? 'job.translateDone' : 'job.illustrateDone')
      else if (failed) statusText = t('job.failed')
      else if (cancelled) statusText = t('job.cancelled')
      else {
        const stageKey = `job.stage.${stage}`
        const stageLabel = t(stageKey)
        const total = Number(job.total) || 0
        const doneCount = Number(job.done) || 0
        statusText = (stageLabel === stageKey ? t('job.stage.queued') : stageLabel)
          + (total > 0 ? ` · ${doneCount}/${total}` : '')
      }
      const total = Number(job.total) || 0
      const doneCount = Number(job.done) || 0
      const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((doneCount / total) * 100))) : 0
      const titleKey = type === 'translate' ? 'job.translateTitle' : 'job.illustrateTitle'
      const errorText = job.error ? String(job.error) : (failed ? t('job.failed') : '')
      return h('div', {
        className: `rk-job${done ? ' rk-job-done' : ''}${failed ? ' rk-job-failed' : ''}`,
        'data-readkit-job': type,
        'aria-busy': running ? 'true' : undefined,
      },
        h('div', { className: 'rk-job-head' },
          h('span', { className: 'rk-job-title' }, t(titleKey)),
          h('span', { className: 'rk-job-status', 'data-readkit-job-status': '', role: 'status' }, statusText),
          h('span', { className: 'rk-job-actions' },
            failed
              ? h('button', {
                  type: 'button',
                  className: 'rk-btn rk-btn-accent',
                  'data-readkit-job-retry': '',
                  onClick: () => onRetry && onRetry(type),
                }, t('job.retry'))
              : null,
            h('button', {
              type: 'button',
              className: 'rk-btn rk-btn-outline',
              'data-readkit-job-cancel': '',
              disabled: !running || !job.jobId,
              title: t('job.cancel'),
              onClick: () => onCancel && onCancel(type),
            }, t('job.cancel')),
            h('button', {
              type: 'button',
              className: 'rk-btn',
              'data-readkit-job-dismiss': '',
              disabled: running,
              title: t('job.dismiss'),
              onClick: () => onDismiss && onDismiss(type),
            }, t('job.dismiss')),
          ),
        ),
        h('div', {
          className: 'rk-job-bar',
          'data-readkit-job-progress': '',
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': total,
          'aria-valuenow': Math.min(doneCount, total > 0 ? total : doneCount),
        }, h('div', { className: 'rk-job-fill', style: { width: `${percent}%` } })),
        errorText ? h('div', { className: 'rk-job-error', 'data-readkit-job-error': '', role: 'alert' }, errorText) : null,
      )
    }

    /** 聊天回答是 Markdown；这里用纯元素渲染常用子集，避免显示 ** / ## 原样符号，也不使用 innerHTML。 */
    function askInline(text, keyPrefix) {
      const value = String(text ?? '')
      if (!value) return null
      const parts = []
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

    function renderAskMarkdown(text) {
      const source = String(text ?? '').replace(/\r\n?/g, '\n')
      const blocks = []
      let paragraphs = []
      let list = null
      let code = null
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
        if (bullet || ordered) {
          pushParagraph()
          const isOrdered = Boolean(ordered)
          if (!list || list.ordered !== isOrdered) {
            flushList()
            list = { ordered: isOrdered, items: [] }
          }
          list.items.push((bullet || ordered)[2])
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

    function AskSheet({
      t, messages, input, streaming, status, error, selectionHint,
      inputRef, listRef, onInput, onSend, onStop, onRetry, onClear, onClose,
    }) {
      const hasConversation = Array.isArray(messages) && messages.length > 0
      // 把 Tab 焦点留在弹窗内：输入框、清空、停止、发送与关闭按钮之间循环。
      const trapTab = (event) => {
        if (event.key !== 'Tab') return
        const root = event.currentTarget
        if (!root || typeof root.querySelectorAll !== 'function') return
        const nodes = Array.from(root.querySelectorAll(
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
      return h('div', {
        className: 'rk-ask-overlay',
        'data-readkit-ask-popup': '',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('ask.title'),
        onClick: (event) => {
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
              onChange: (event) => onInput(event.target.value),
              onKeyDown: (event) => {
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
    function WordbookView({ t, onBack }) {
      const [items, setItems] = useState(null)
      const [stats, setStats] = useState(null)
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
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(learningErrorText(t, data, 'wordbook.error'))
            if (!live) return
            const list = Array.isArray(data?.items) ? data.items : []
            setItems(list)
            setStats(data?.stats && typeof data.stats === 'object' ? data.stats : recomputeVocabStats(null, list))
          })
          .catch(errorValue => {
            if (!live) return
            setItems([])
            setError(readableError(t, errorValue, 'wordbook.error'))
          })
        return () => { live = false }
      }, [reloads])

      async function removeWord(item) {
        if (!item || !item.id || deleting) return
        const id = String(item.id)
        setDeleteError('')
        setDeleting(id)
        try {
          const response = await fetch(learningUrl('vocab', { id }), { method: 'DELETE' })
          const data = await response.json().catch(() => null)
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
    function ReviewView({ t, onBack }) {
      const [cards, setCards] = useState(null)
      const [stats, setStats] = useState(null)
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
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(learningErrorText(t, data, 'review.loadFailed'))
            if (!live) return
            setCards(Array.isArray(data?.cards) ? data.cards : [])
            setStats(data?.stats && typeof data.stats === 'object' ? data.stats : null)
          })
          .catch(errorValue => {
            if (!live) return
            setCards([])
            setError(readableError(t, errorValue, 'review.loadFailed'))
          })
        return () => { live = false }
      }, [reloads])

      const list = Array.isArray(cards) ? cards : []
      const card = cards !== null && index < list.length ? list[index] : null
      const total = list.length

      async function grade(value) {
        if (!card || busy || !revealed) return
        setBusy(true)
        setGradeError('')
        try {
          const response = await fetch(learningUrl('review'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: card.id, grade: value }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(learningErrorText(t, data, 'review.gradeFailed'))
          if (data?.stats && typeof data.stats === 'object') setStats(data.stats)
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
                  [1, 2, 3, 4].map(value => {
                    const preview = card.preview && typeof card.preview === 'object'
                      ? card.preview[value] ?? card.preview[String(value)] ?? ''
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

    function ResumeCard({ t, recent, onOpenBook }) {
      const resume = recent.history.state
      const progress = Math.round((resume?.positions[resume.last]?.ratio || 0) * 100)
      return h('button', {
        type: 'button', className: 'rk-resume', 'data-readkit-resume': recent.id,
        onClick: () => onOpenBook(recent, resume.last),
      },
        h('span', { className: 'rk-resume-label' }, t('reading.resume'), h(Icon, { name: 'chevronRight' })),
        h('span', { className: 'rk-book-title' }, recent.title),
        h('span', { className: 'rk-resume-sub' }, resume.title),
        h('span', { className: 'rk-book-meta' }, fill(t('reading.position'), { no: resume.last, percent: progress })),
        h('span', { className: 'rk-book-progress' },
          h('span', { className: 'rk-progress-fill', style: { width: progress + '%' } })),
      )
    }

    /** 书架：所有书 + 进度 + 添加书籍。 */
    function ShelfView({ t, appearanceMenu, histories, onWarning, onOpenBook, onOpenWordbook, onOpenReview }) {
      const [books, setBooks] = useState(null)
      const [inPackage, setInPackage] = useState(false)
      const [failed, setFailed] = useState('')
      const [reloads, setReloads] = useState(0)
      const [importing, setImporting] = useState('')
      const [importError, setImportError] = useState('')
      const [added, setAdded] = useState(null)
      const [removing, setRemoving] = useState('')
      const [removeError, setRemoveError] = useState('')
      const fileInput = useRef(null)

      useEffect(() => {
        let live = true
        fetch('/readkit/api/books')
          .then(response => response.json())
          .then(data => {
            if (!live) return
            if (data.readingUnavailable) onWarning('reading.saveFailed')
            setBooks((data.books ?? []).map(book => {
              const key = book.readingKey || book.id
              if (!histories.has(key)) histories.set(key, readingHistory(book, onWarning))
              return { ...book, history: histories.get(key) }
            }))
            setInPackage(Boolean(data.inPackage))
            setFailed('')
          })
          .catch(error => { if (live) setFailed(String(error)) })
        return () => { live = false }
      }, [reloads])

      async function addBook(file) {
        setImportError('')
        setAdded(null)
        const dot = String(file.name).lastIndexOf('.')
        const ext = dot >= 0 ? String(file.name).slice(dot).toLowerCase() : ''
        if (!SUPPORTED_EXT.has(ext)) {
          setImportError(t('import.unsupported'))
          return
        }
        if (file.size > MAX_IMPORT_BYTES) {
          setImportError(t('import.tooLarge'))
          return
        }
        setImporting(file.name)
        try {
          let response
          try {
            response = await fetch(`/readkit/api/import?name=${encodeURIComponent(file.name)}`, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: file,
            })
          } catch {
            throw new Error(t('import.errorNetwork'))
          }
          let data = null
          try { data = await response.json() } catch { /* 非 JSON 错误响应 */ }
          if (!response.ok || !data?.ok) throw new Error(importErrorText(t, response.status, data))
          setAdded({ ...(data.book ?? {}), name: file.name })
          setReloads(value => value + 1)
        } catch (error) {
          setImportError(String(error?.message ?? error))
        } finally {
          setImporting('')
        }
      }

      async function removeBook(book) {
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
          let response
          try {
            response = await fetch(`/readkit/api/remove?id=${encodeURIComponent(id)}`, { method: 'POST' })
          } catch {
            throw new Error(t('book.removeFailed'))
          }
          let data = null
          try { data = await response.json() } catch { /* 非 JSON 错误响应 */ }
          if (!response.ok || !data?.ok) {
            const message = typeof data?.error === 'string' ? data.error.trim() : ''
            throw new Error(message || t('book.removeFailed'))
          }
          book.history.forget()
          histories.delete(book.readingKey || id)
          setBooks(previous => Array.isArray(previous)
            ? previous.filter(item => item && item.id !== id)
            : previous)
          setAdded(current => (current && current.id === id ? null : current))
        } catch (error) {
          setRemoveError(String(error?.message ?? error) || t('book.removeFailed'))
        } finally {
          setRemoving('')
        }
      }

      const recent = books?.reduce((best, book) => {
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
          onChange: (event) => {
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
                    }, t(WARNING_KEYS[warning] ?? 'import.warnOther'))))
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
            recent && !failed ? h(ResumeCard, { t, recent, onOpenBook }) : null,
            failed
              ? h('div', { className: 'rk-error' }, `${t('error')}: ${failed}`)
              : books === null
                ? h('div', { className: 'rk-note' }, t('shelf.loading'))
                : books.length === 0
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
    function BookView({ t, appearanceMenu, bookId, history, onForget, lastNo, onBack, onOpenChapter }) {
      const [book, setBook] = useState(null)
      useLayoutEffect(() => { history.lastChapter = null }, [history])
      const [bookError, setBookError] = useState('')
      const [bookmarks, setBookmarks] = useState([])
      const [reloads, setReloads] = useState(0)
      const [query, setQuery] = useState('')
      const [results, setResults] = useState(null)
      const [searchTotal, setSearchTotal] = useState(0)
      const [searchTruncated, setSearchTruncated] = useState(false)
      const [searching, setSearching] = useState(false)
      const [searchFailed, setSearchFailed] = useState(false)
      const [illustratedNos, setIllustratedNos] = useState(() => new Set())
      const [removing, setRemoving] = useState(false)
      const [removeError, setRemoveError] = useState('')
      const listRef = useRef(null)
      const debounceRef = useRef(null)
      const searchToken = useRef(0)
      const loadedRef = useRef(false)

      useEffect(() => {
        let live = true
        setBookError('')
        fetch(`/readkit/api/book?id=${encodeURIComponent(bookId)}`)
          .then(async response => {
            if (!response.ok) throw new Error('book request failed')
            return response.json()
          })
          .then(data => { if (live) setBook(data) })
          .catch(() => { if (live) setBookError(t('book.loadFailed')) })
        return () => { live = false }
      }, [bookId, reloads])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/bookmarks?id=${encodeURIComponent(bookId)}`)
          .then(response => response.json())
          .then(data => {
            if (live) setBookmarks(Array.isArray(data?.bookmarks) ? data.bookmarks : [])
          })
          .catch(() => {})
        return () => { live = false }
      }, [bookId, reloads])

      // 目录里标记已有插图本的章节；请求失败静默，不影响目录。
      useEffect(() => {
        let live = true
        fetch(`/readkit/api/illustrated?id=${encodeURIComponent(bookId)}`)
          .then(response => {
            if (!response.ok) throw new Error(`readkit illustrated failed: ${response.status}`)
            return response.json()
          })
          .then(data => {
            if (!live) return
            const next = new Set()
            for (const item of Array.isArray(data?.editions) ? data.editions : []) {
              if (!item || (item.status !== undefined && item.status !== 'ready')) continue
              const chapterNo = Number(item.chapterNo)
              if (Number.isFinite(chapterNo)) next.add(chapterNo)
            }
            setIllustratedNos(next)
          })
          .catch(() => {})
        return () => { live = false }
      }, [bookId, reloads])

      // 从阅读器回到目录时定位到刚读的章节。
      useEffect(() => {
        if (!book || lastNo === null || lastNo === undefined || loadedRef.current) return
        loadedRef.current = true
        const row = listRef.current?.querySelector(`[data-chapter="${lastNo}"]`)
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
        searchToken.current += 1
        cancelDebounce()
        setResults(null)
        setSearchTotal(0)
        setSearchTruncated(false)
        setSearching(false)
        setSearchFailed(false)
      }

      const runSearch = (raw) => {
        const q = String(raw ?? '').trim()
        cancelDebounce()
        if (!q) {
          resetSearch()
          return
        }
        const token = ++searchToken.current
        setSearching(true)
        setSearchFailed(false)
        fetch(`/readkit/api/search?id=${encodeURIComponent(bookId)}&q=${encodeURIComponent(q)}`)
          .then(response => {
            if (!response.ok) throw new Error(`readkit search failed: ${response.status}`)
            return response.json()
          })
          .then(data => {
            if (token !== searchToken.current) return
            const list = Array.isArray(data?.results) ? data.results : []
            setResults(list)
            setSearchTotal(typeof data?.total === 'number' ? data.total : list.length)
            setSearchTruncated(Boolean(data?.truncated))
            setSearching(false)
          })
          .catch(() => {
            if (token !== searchToken.current) return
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
        searchToken.current += 1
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
          let response
          try {
            response = await fetch(`/readkit/api/remove?id=${encodeURIComponent(bookId)}`, { method: 'POST' })
          } catch {
            throw new Error(t('book.removeFailed'))
          }
          let data = null
          try { data = await response.json() } catch { /* 非 JSON 错误响应 */ }
          if (!response.ok || !data?.ok) {
            const message = typeof data?.error === 'string' ? data.error.trim() : ''
            throw new Error(message || t('book.removeFailed'))
          }
          onForget()
          onBack()
        } catch (error) {
          setRemoveError(String(error?.message ?? error) || t('book.removeFailed'))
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
                        onChange: (event) => setQuery(event.target.value),
                        onKeyDown: (event) => {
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

    /** 插图本：在面板内用 sandbox iframe 只读展示，可返回章节或在新标签打开。 */
    function IllustrationView({ t, edition, onBack }) {
      const url = typeof edition?.url === 'string' ? edition.url : ''
      const title = typeof edition?.title === 'string' && edition.title
        ? edition.title
        : t('illustration.frameTitle')
      return h('div', { className: 'rk-view', 'data-readkit-illustration': '' },
        h('div', { className: 'rk-bar' },
          h(BackButton, {
            label: t('illustration.back'),
            title: t('illustration.back'),
            onClick: onBack,
            'data-readkit-illustration-back': '',
            'data-readkit-back': '',
          }),
          h('span', { className: 'rk-bar-title', title }, title),
          h('a', {
            'data-readkit-illustration-newtab': '',
            href: url || '#',
            target: '_blank',
            rel: 'noopener noreferrer',
            className: 'rk-btn rk-btn-outline',
          }, t('illustration.newtab')),
        ),
        h('iframe', {
          'data-readkit-illustration-frame': '',
          src: url,
          sandbox: '',
          title,
          referrerPolicy: 'no-referrer',
          className: 'rk-frame',
        }),
      )
    }

    /** 阅读器：顶部章节栏 + 模式 rail + 纸感阅读面；查词、学习、问问 AI、插图本与任务进度都在这里。 */
    const Paragraphs = React.memo(function Paragraphs({ paragraphs, highlight }) {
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

    const ParallelText = React.memo(function ParallelText({ sourceBlocks, translationBlocks }) {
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

    const ChineseText = React.memo(function ChineseText({ translatedTitle, translationBlocks }) {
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

    function ReadingModes({ t, safeMode, available, modeReasons, selectReadingMode, immersive }) {
      const modeRailRef = useRef(null)
      const railItems = [
        ['original', 'mode.original'],
        ['parallel', 'mode.parallel'],
        ['zh', 'mode.zh'],
        ['mixed-zh-en', 'mode.mixedZhEn'],
        ['mixed-en-zh', 'mode.mixedEnZh'],
        ['annotate', 'mode.annotate'],
      ]
      useLayoutEffect(() => {
        const rail = modeRailRef.current
        if (safeMode === 'original') {
          if (rail) rail.scrollLeft = 0
          return
        }
        const selected = rail?.querySelector('[aria-pressed="true"]')
        if (!selected) return
        const bounds = rail.getBoundingClientRect()
        const item = selected.getBoundingClientRect()
        if (item.left < bounds.left) rail.scrollLeft += item.left - bounds.left - 6
        else if (item.right > bounds.right) rail.scrollLeft += item.right - bounds.right + 6
      }, [safeMode, immersive])

      return h('div', {
        ref: modeRailRef,
        className: 'rk-rail',
        'data-readkit-modes': '',
        role: 'group',
        'aria-label': t('mode.group'),
      }, [railItems.slice(0, 3), railItems.slice(3)].map((items, group) => h('div', {
        className: 'rk-mode-group', key: group, role: 'group',
        'aria-label': t(group ? 'mode.studyGroup' : 'mode.readGroup'),
      }, items.map(([value, labelKey]) => {
        const label = t(labelKey)
        const isAvailable = Boolean(available[value])
        const reason = modeReasons[value] || ''
        const attrs = {
          key: value,
          type: 'button',
          className: 'rk-mode',
          'data-readkit-reading-mode': value,
          'aria-pressed': safeMode === value ? 'true' : 'false',
          disabled: !isAvailable,
          title: isAvailable ? label : (reason || label),
          'aria-label': label,
          onClick: () => selectReadingMode(value),
        }
        if (!isAvailable) attrs['aria-label'] = `${label} · ${reason || t('mode.whyError')}`
        if (value === 'original' || value === 'parallel' || value === 'zh') attrs['data-readkit-mode'] = value
        if (value === 'mixed-zh-en') attrs['data-readkit-study-direction'] = 'zh-en'
        if (value === 'mixed-en-zh') attrs['data-readkit-study-direction'] = 'en-zh'
        if (value === 'annotate') attrs['data-readkit-study-mode'] = 'annotate'
        return h('button', attrs, label)
      }))))
    }

    function ReaderView({
      t, appearanceMenu, bookId, no, jump, session, history,
      onBack, onSwitchChapter, onOpenIllustration,
      immersive, canImmersive, onToggleImmersive, onExitImmersive,
      jobs, onStartTranslate, onStartIllustrate, onCancelJob, onDismissJob, onRetryJob,
      chapterRefresh,
    }) {
      const id = bookId
      const [, refreshCompletion] = useState(0)
      const completed = history.state.completed.has(no)
      function toggleCompleted() {
        if (completed) history.state.completed.delete(no)
        else history.state.completed.add(no)
        history.flush()
        refreshCompletion(value => value + 1)
      }
      // Keep just the visible chapter in memory while its illustration is open.
      // The normal fetch still revalidates it on return.
      const [result, setResult] = useState(() => history.lastChapter?.no === no ? history.lastChapter : null)
      const [reloads, setReloads] = useState(0)
      const [book, setBook] = useState(null)
      const [bookmarks, setBookmarks] = useState([])
      const [bookmarkBusy, setBookmarkBusy] = useState(false)
      const [bookmarkError, setBookmarkError] = useState('')
      const [editions, setEditions] = useState([])
      const [editionsLoaded, setEditionsLoaded] = useState(false)
      const [readingMode, setReadingMode] = useState(history.state.mode)
      const [studyLevel, setStudyLevel] = useState(history.state.level)
      const [studyRatio, setStudyRatio] = useState(String(history.state.ratio))
      const [studyResults, setStudyResults] = useState(() => (
        session && session.studyResults && typeof session.studyResults === 'object' ? session.studyResults : {}))
      const [studyConfig, setStudyConfig] = useState(null)
      const [studyConfigState, setStudyConfigState] = useState('idle')
      const [studyConfigError, setStudyConfigError] = useState('')
      const [studyGenerating, setStudyGenerating] = useState(false)
      const [studyError, setStudyError] = useState('')
      const [lookup, setLookup] = useState(null)
      const [askOpen, setAskOpen] = useState(false)
      const [askMessages, setAskMessages] = useState([])
      const [askInput, setAskInput] = useState('')
      const [askStreaming, setAskStreaming] = useState(false)
      const [askStatus, setAskStatus] = useState('idle')
      const [askError, setAskError] = useState('')
      const [askSelection, setAskSelection] = useState('')

      const aliveRef = useRef(true)
      const scrollerRef = useRef(null)
      const noRef = useRef(no)
      const lastNoRef = useRef(no)
      const lookupToken = useRef(0)
      const configToken = useRef(0)
      const studyToken = useRef(0)
      const askToken = useRef(0)
      const askControllerRef = useRef(null)
      const pendingScroll = useRef(null)
      const appliedChapterRef = useRef(null)
      const lastSelectionRef = useRef('')
      const selectionStamp = useRef({ word: '', at: 0, source: '' })
      const askInputRef = useRef(null)
      const askListRef = useRef(null)
      const askButtonRef = useRef(null)
      noRef.current = no

      // ---------------------------------------------------------- 派生数据
      const data = result && result.no === no ? result : null
      const text = typeof data?.text === 'string' ? data.text : ''
      const activeJump = jump && Number(jump.no) === Number(no) ? jump : null
      const translation = data && data.translation && typeof data.translation === 'object'
        ? data.translation
        : null
      const translationBlocks = translation && Array.isArray(translation.blocks)
        ? translation.blocks
        : null
      const hasTranslation = Boolean(translation && translationBlocks)
      const canParallel = hasTranslation && translation.aligned !== false
      const language = typeof data?.language === 'string' ? data.language : ''
      const isZh = language === 'zh'
      const chapterReady = Boolean(data && !data.error)
      useLayoutEffect(() => {
        if (chapterReady) history.lastChapter = data
      }, [chapterReady, history, data])
      const sourceBlocks = Array.isArray(data?.blocks) ? data.blocks : (text ? [text] : [])
      const translatedTitle = typeof translation?.title === 'string' ? translation.title.trim() : ''
      const canMixedZhEn = chapterReady && (isZh || hasTranslation)
      const canMixedEnZh = chapterReady && !isZh
      const canAnnotate = chapterReady && !isZh
      const chapterKey = `${id}:${no}`
      const loadingReason = data && data.error ? t('mode.whyError') : t('mode.whyLoading')
      const modeReasons = {
        original: chapterReady ? '' : loadingReason,
        parallel: !chapterReady
          ? loadingReason
          : canParallel
            ? ''
            : (hasTranslation && translation.aligned === false
                ? t('mode.whyNotAligned')
                : (isZh ? t('mode.whyZhChapter') : t('mode.whyNeedTranslate'))),
        zh: !chapterReady
          ? loadingReason
          : hasTranslation
            ? ''
            : (isZh ? t('mode.whyZhChapter') : t('mode.whyNeedTranslate')),
        'mixed-zh-en': !chapterReady
          ? loadingReason
          : canMixedZhEn ? '' : t('mode.whyNeedTranslate'),
        'mixed-en-zh': !chapterReady
          ? loadingReason
          : canMixedEnZh ? '' : t('mode.whyNoEnglishBase'),
        annotate: !chapterReady
          ? loadingReason
          : canAnnotate ? '' : t('mode.whyNoAnnotate'),
      }
      const available = {
        original: chapterReady,
        parallel: canParallel,
        zh: hasTranslation,
        'mixed-zh-en': canMixedZhEn,
        'mixed-en-zh': canMixedEnZh,
        annotate: canAnnotate,
      }
      let safeMode = READING_MODES.includes(readingMode) ? readingMode : 'original'
      if (data && (!chapterReady || !available[safeMode])) safeMode = 'original'
      if (activeJump) safeMode = 'original'
      const effectiveMode = safeMode
      const studyModeName = effectiveMode === 'annotate'
        ? 'annotate'
        : (effectiveMode === 'mixed-zh-en' || effectiveMode === 'mixed-en-zh') ? 'mixed' : null
      const studyDirection = effectiveMode === 'mixed-en-zh' ? 'en-zh' : 'zh-en'
      const studyKey = studyModeName === 'annotate'
        ? 'annotate'
        : studyModeName === 'mixed' ? `mixed:${studyDirection}` : ''
      const activeStudyResult = studyKey ? (studyResults[studyKey] || null) : null
      const isStudy = Boolean(studyModeName)
      const studyLlmReady = studyConfigState === 'ready' && studyConfig?.llmAvailable === true
      const canGenerateStudy = Boolean(data && !data.error && isStudy && studyLlmReady && !studyGenerating)
      const toc = Array.isArray(book?.toc) ? book.toc : []
      const tocIndex = toc.findIndex(item => Number(item.no) === Number(no))
      const currentToc = tocIndex >= 0 ? toc[tocIndex] : null
      const bookTitle = typeof book?.title === 'string' && book.title ? book.title : id
      const title = (typeof data?.title === 'string' && data.title)
        ? data.title
        : (typeof currentToc?.title === 'string' ? currentToc.title : '')
      const chapterPages = currentToc?.pages ?? ''
      const chapterChars = Number(currentToc?.chars ?? data?.chars ?? 0)
      const chapterPosition = tocIndex >= 0 ? `${tocIndex + 1} / ${toc.length}` : ''
      const prevChapter = tocIndex > 0 ? toc[tocIndex - 1] : null
      const nextChapter = tocIndex >= 0 && tocIndex < toc.length - 1 ? toc[tocIndex + 1] : null
      const bookmarked = bookmarks.some(item => Number(item.no) === Number(no))
      const chapterEditions = editions.filter(item => (
        item && Number(item.chapterNo) === Number(no)
        && (item.status === undefined || item.status === 'ready')
        && typeof item.url === 'string' && item.url.length > 0
      ))
      const currentEdition = chapterEditions.reduce((best, item) => (
        !best || editionVersionOf(item) >= editionVersionOf(best) ? item : best
      ), null)
      const translateJob = jobs?.translate && jobs.translate.key === chapterKey ? jobs.translate : null
      const illustrateJob = jobs?.illustrate && jobs.illustrate.key === chapterKey ? jobs.illustrate : null
      const translateJobRunning = Boolean(translateJob && (translateJob.status === 'running' || translateJob.status === 'starting'))
      const illustrateJobRunning = Boolean(illustrateJob && (illustrateJob.status === 'running' || illustrateJob.status === 'starting'))
      const translationStatus = !chapterReady
        ? ''
        : isZh
          ? t('chapter.zhSource')
          : hasTranslation
            ? (translation.stale === true ? t('chapter.translationStale') : t('chapter.translationReady'))
            : t('chapter.translationNone')
      const showTranslate = Boolean(data && !data.error && language !== 'zh'
        && (!hasTranslation || translation.stale === true))

      // ---------------------------------------------------------- 阅读位置 / 查词 / 学习
      function capturePosition() {
        const el = scrollerRef.current
        pendingScroll.current = el ? Math.max(0, el.scrollTop) : null
      }

      function handleScroll(event) {
        const el = event.currentTarget
        if (!el) return
        if (!chapterReady || appliedChapterRef.current !== chapterKey || el.clientHeight === 0) return
        history.record(no, title, readingPosition(el, effectiveMode))
      }

      useLayoutEffect(() => {
        if (!chapterReady) return
        history.record(no, title)
        window.addEventListener('pagehide', history.flush)
        return () => {
          window.removeEventListener('pagehide', history.flush)
          history.flush()
        }
      }, [history, chapterReady, no, title])

      function selectReadingMode(next) {
        if (!READING_MODES.includes(next) || !available[next]) return
        history.state.mode = next
        history.flush()
        if (next === safeMode) return
        capturePosition()
        setReadingMode(next)
      }

      function closeLookup() {
        lookupToken.current += 1
        setLookup(null)
      }

      async function triggerLookup(rawWord, options) {
        const force = Boolean(options && options.force)
        const word = force
          ? String(rawWord ?? '').trim().slice(0, 80)
          : cleanWordSelection(rawWord)
        if (!word) return
        const sentence = options && typeof options.sentence === 'string'
          ? options.sentence.replace(/\s+/g, ' ').trim().slice(0, 1000)
          : ''
        const gloss = options && typeof options.gloss === 'string'
          ? options.gloss.trim().slice(0, 500)
          : ''
        const token = ++lookupToken.current
        const chapterNo = no
        setLookup({ status: 'loading', word, seq: token, sentence, gloss })
        try {
          const body = { word }
          if (sentence) body.sentence = sentence
          if (gloss) body.gloss = gloss
          const response = await fetch(learningUrl('lookup'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const value = await response.json().catch(() => null)
          if (!aliveRef.current || noRef.current !== chapterNo || lookupToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, value, 'lookup.failed'))
          setLookup({
            status: 'ready',
            word,
            seq: token,
            sentence,
            gloss,
            entry: normalizeLookupEntry(value?.entry, word),
            saved: Boolean(value?.saved),
            saving: false,
            saveError: '',
          })
        } catch (error) {
          if (!aliveRef.current || noRef.current !== chapterNo || lookupToken.current !== token) return
          setLookup({
            status: 'error',
            word,
            seq: token,
            sentence,
            gloss,
            entry: null,
            saved: false,
            error: readableError(t, error, 'lookup.failed'),
          })
        }
      }

      async function saveLookup() {
        const current = lookup
        if (!current || current.status !== 'ready' || current.saved || current.saving) return
        const seq = current.seq
        setLookup(previous => (
          previous && previous.seq === seq
            ? { ...previous, saving: true, saveError: '' }
            : previous
        ))
        const entry = current.entry || normalizeLookupEntry(null, current.word)
        const body = {
          en: entry.word,
          zh: entry.meaning_zh,
          phonetic: entry.phonetic,
          pos: entry.pos,
          sentence: current.sentence || '',
          example_en: entry.example_en,
          example_zh: entry.example_zh,
          mnemonic: entry.mnemonic,
          source: {
            bookId: id,
            bookTitle,
            chapterNo: no,
            chapterTitle: title || data?.title || '',
          },
        }
        try {
          const response = await fetch(learningUrl('vocab'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const value = await response.json().catch(() => null)
          if (!response.ok) throw new Error(learningErrorText(t, value, 'lookup.saveFailed'))
          setLookup(previous => (
            previous && previous.seq === seq
              ? { ...previous, saved: true, saving: false, saveError: '' }
              : previous
          ))
        } catch (error) {
          setLookup(previous => (
            previous && previous.seq === seq
              ? { ...previous, saving: false, saveError: readableError(t, error, 'lookup.saveFailed') }
              : previous
          ))
        }
      }

      // 双击或拖选英文词/短语触发查词；没有选择或不是英文时不发请求。
      function handleTextSelection(event, source) {
        if (effectiveMode !== 'original' || askOpen) return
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

      function applyStudyConfig(value) {
        const llm = value && value.llm && typeof value.llm === 'object' ? value.llm : {}
        const tts = value && value.tts && typeof value.tts === 'object' ? value.tts : {}
        return {
          llmAvailable: llm.available === true,
          ttsAvailable: tts.available === true,
          levels: Array.isArray(value?.levels) ? value.levels : null,
          defaultLevel: typeof value?.defaultLevel === 'string' ? value.defaultLevel : null,
          ratioRange: value && value.ratioRange && typeof value.ratioRange === 'object' ? value.ratioRange : null,
        }
      }

      async function fetchStudyConfig() {
        const token = ++configToken.current
        const chapterNo = no
        setStudyConfigState('loading')
        setStudyConfigError('')
        try {
          const response = await fetch(learningUrl('config'))
          const value = await response.json().catch(() => null)
          if (!aliveRef.current || noRef.current !== chapterNo || configToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, value, 'study.configError'))
          setStudyConfig(applyStudyConfig(value))
          setStudyConfigState('ready')
        } catch (error) {
          if (!aliveRef.current || noRef.current !== chapterNo || configToken.current !== token) return
          setStudyConfig(null)
          setStudyConfigState('error')
          setStudyConfigError(readableError(t, error, 'study.configError'))
        }
      }

      async function generateStudy() {
        if (studyGenerating || !canGenerateStudy) return
        const modeValue = studyModeName === 'mixed' ? 'mixed' : 'annotate'
        if (modeValue === 'annotate' && !canAnnotate) return
        const directionValue = modeValue === 'mixed' ? studyDirection : null
        if (modeValue === 'mixed') {
          if (directionValue === 'zh-en' && !canMixedZhEn) return
          if (directionValue === 'en-zh' && !canMixedEnZh) return
        }
        const level = STUDY_LEVELS.includes(studyLevel) ? studyLevel : 'B1'
        let ratio = null
        if (modeValue === 'mixed') {
          const parsed = Math.round(Number(studyRatio))
          ratio = Number.isFinite(parsed) ? Math.min(30, Math.max(5, parsed)) : 12
        }
        const payload = { id, no, mode: modeValue, level, ratio }
        if (modeValue === 'mixed') payload.direction = directionValue
        const key = studyKey
        const token = ++studyToken.current
        const chapterNo = no
        capturePosition()
        setStudyGenerating(true)
        setStudyError('')
        try {
          const response = await fetch(learningUrl('generate'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const value = await response.json().catch(() => null)
          if (!aliveRef.current || noRef.current !== chapterNo || studyToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, value, 'study.generateFailed'))
          const resultValue = value && value.result && typeof value.result === 'object' ? value.result : null
          if (!resultValue || !Array.isArray(resultValue.blocks)) throw new Error(t('study.invalidResult'))
          setStudyResults(previous => ({ ...previous, [key]: resultValue }))
        } catch (error) {
          if (!aliveRef.current || noRef.current !== chapterNo || studyToken.current !== token) return
          setStudyError(readableError(t, error, 'study.generateFailed'))
        } finally {
          if (aliveRef.current && noRef.current === chapterNo && studyToken.current === token) {
            setStudyGenerating(false)
          }
        }
      }

      function refresh() {
        setBookmarkError('')
        setReloads(value => value + 1)
      }

      async function toggleBookmark() {
        if (bookmarkBusy) return
        setBookmarkError('')
        setBookmarkBusy(true)
        const chapterNo = no
        try {
          if (bookmarked) {
            const response = await fetch(
              `/readkit/api/bookmarks?id=${encodeURIComponent(id)}&no=${encodeURIComponent(chapterNo)}`,
              { method: 'DELETE' })
            const value = await response.json().catch(() => null)
            if (!response.ok || !value?.ok) throw new Error('bookmark delete failed')
            setBookmarks(list => list.filter(item => Number(item.no) !== Number(chapterNo)))
          } else {
            const el = scrollerRef.current
            const maxScroll = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
            const ratio = maxScroll > 0 && el
              ? Math.min(1, Math.max(0, el.scrollTop / maxScroll))
              : 0
            const offset = Math.round(ratio * text.length)
            const response = await fetch('/readkit/api/bookmarks', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id, no: chapterNo, offset }),
            })
            const value = await response.json().catch(() => null)
            if (!response.ok || !value?.ok || !value.bookmark) {
              throw new Error('bookmark create failed')
            }
            setBookmarks(list => {
              const next = list.filter(item => Number(item.no) !== Number(chapterNo))
              next.push(value.bookmark)
              next.sort((a, b) => Number(a.no) - Number(b.no))
              return next
            })
          }
        } catch (error) {
          if (noRef.current === chapterNo) setBookmarkError(t('bookmark.failed'))
        } finally {
          if (noRef.current === chapterNo) setBookmarkBusy(false)
        }
      }

      // ---------------------------------------------------------- 问问 AI（面板内 SSE）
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

      async function sendAsk(history, selectionText) {
        const base = (Array.isArray(history) ? history : [])
          .filter(message => message && (message.role === 'user' || message.role === 'assistant'))
          .map(message => ({ role: message.role, content: String(message.content ?? '') }))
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
        }
        if (selection) body.selection = selection
        let answer = ''
        let streamError = ''
        const updateAssistant = (value) => {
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
        const handleEvent = (eventValue) => {
          if (!eventValue || typeof eventValue !== 'object') return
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
        const consumeBlock = (block) => {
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
            const value = await response.json().catch(() => null)
            const message = value && typeof value.error === 'string' && value.error.trim()
              ? value.error.trim()
              : t('ask.failed')
            throw new Error(message)
          }
          if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader()
            const DecoderCtor = typeof TextDecoder === 'function' ? TextDecoder : null
            const decoder = DecoderCtor ? new DecoderCtor() : null
            let buffer = ''
            const pump = (chunkText) => {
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
            let parsed = null
            if (trimmedRaw.startsWith('{')) {
              try { parsed = JSON.parse(trimmedRaw) } catch { parsed = null }
            }
            if (parsed && typeof parsed === 'object') {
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
          if ((controller && controller.signal.aborted) || (error && error.name === 'AbortError')) {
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
        if (!data || data.error) return
        closeLookup()
        const selection = captureSelectionText()
        setAskError('')
        setAskOpen(true)
        setAskSelection(selection)
        if (askMessages.length === 0 && !askStreaming) {
          const first = [{ role: 'user', content: t('ask.first') }]
          setAskInput('')
          sendAsk(first, selection)
        }
      }

      function submitAsk() {
        if (askStreaming) return
        const textValue = String(askInput || '').trim()
        if (!textValue || !data || data.error) return
        const history = []
        for (const message of askMessages) {
          if (!message) continue
          if (message.role === 'user') history.push({ role: 'user', content: String(message.content ?? '') })
          else if (message.role === 'assistant' && message.content) history.push({ role: 'assistant', content: String(message.content) })
        }
        history.push({ role: 'user', content: textValue })
        setAskInput('')
        sendAsk(history, askSelection)
      }

      function retryAsk() {
        if (askStreaming) return
        const history = []
        for (const message of askMessages) {
          if (!message) continue
          if (message.role === 'user') history.push({ role: 'user', content: String(message.content ?? '') })
          else if (message.role === 'assistant' && message.content) history.push({ role: 'assistant', content: String(message.content) })
        }
        while (history.length > 0 && history[history.length - 1].role === 'assistant') history.pop()
        if (history.length === 0 || history[history.length - 1].role !== 'user') return
        sendAsk(history, askSelection)
      }

      function stopAsk() {
        if (!askStreaming) return
        askToken.current += 1
        abortAskController()
        setAskStreaming(false)
        setAskStatus('stopped')
      }

      function closeAsk() {
        askToken.current += 1
        abortAskController()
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
        askToken.current += 1
        abortAskController()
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

      // ---------------------------------------------------------- 生命周期与同步
      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          lookupToken.current += 1
          configToken.current += 1
          studyToken.current += 1
          askToken.current += 1
          abortAskController()
        }
      }, [])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/chapter?id=${encodeURIComponent(id)}&no=${no}`)
          .then(response => {
            if (!response.ok) throw new Error(`readkit chapter failed: ${response.status}`)
            return response.json()
          })
          .then(value => { if (live) setResult({ ...(value ?? {}), no }) })
          .catch(() => {
            if (!live) return
            // 刷新失败时保留已经可读的原文，不把整个面板换成错误。
            setResult(previous => (
              previous && previous.no === no && !previous.error
                ? previous
                : { no, error: t('error') }
            ))
          })
        return () => { live = false }
      }, [id, no, reloads, chapterRefresh])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/book?id=${encodeURIComponent(id)}`)
          .then(response => (response.ok ? response.json() : Promise.reject(new Error('book failed'))))
          .then(value => { if (live) setBook(value) })
          .catch(() => {})
        return () => { live = false }
      }, [id, reloads])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/bookmarks?id=${encodeURIComponent(id)}`)
          .then(response => response.json())
          .then(value => {
            if (live) setBookmarks(Array.isArray(value?.bookmarks) ? value.bookmarks : [])
          })
          .catch(() => {})
        return () => { live = false }
      }, [id, reloads])

      useEffect(() => {
        let live = true
        setEditionsLoaded(false)
        fetch(`/readkit/api/illustrated?id=${encodeURIComponent(id)}`)
          .then(response => {
            if (!response.ok) throw new Error(`readkit illustrated failed: ${response.status}`)
            return response.json()
          })
          .then(value => {
            if (!live) return
            setEditions(Array.isArray(value?.editions) ? value.editions : [])
          })
          .catch(() => { /* 插图本列表读取失败时静默，不影响原文阅读 */ })
          .finally(() => { if (live) setEditionsLoaded(true) })
        return () => { live = false }
      }, [id, reloads, chapterRefresh])

      // 切换章节：关闭弹层、清理学习/查词状态，并恢复本书首选模式与章节学习结果。
      useEffect(() => {
        if (lastNoRef.current === no) return
        lastNoRef.current = no
        askToken.current += 1
        abortAskController()
        setAskStreaming(false)
        setAskOpen(false)
        setAskMessages([])
        setAskInput('')
        setAskError('')
        setAskStatus('idle')
        setAskSelection('')
        lastSelectionRef.current = ''
        lookupToken.current += 1
        configToken.current += 1
        studyToken.current += 1
        selectionStamp.current = { word: '', at: 0, source: '' }
        setLookup(null)
        setStudyConfig(null)
        setStudyConfigState('idle')
        setStudyConfigError('')
        setStudyGenerating(false)
        setStudyError('')
        setBookmarkBusy(false)
        setBookmarkError('')
        setReadingMode(history.state.mode)
        setStudyResults(session.studyResults || {})
        pendingScroll.current = null
        appliedChapterRef.current = null
      }, [no])

      useEffect(() => {
        if (history.state.level === studyLevel && history.state.ratio === Number(studyRatio)) return
        history.state.level = studyLevel
        history.state.ratio = Number(studyRatio)
        history.flush()
      }, [history, studyLevel, studyRatio])

      useEffect(() => {
        session.studyResults = studyResults
      }, [studyResults])

      // 搜索/书签跳转仍按原文定位：有跳转时进入原文模式。
      useEffect(() => {
        if (activeJump) setReadingMode('original')
      }, [activeJump])

      // 章节或译文变化后，当前模式不可用时回退到原文。
      useEffect(() => {
        if (!data) return
        if (readingMode !== safeMode) setReadingMode(safeMode)
      }, [data, readingMode, safeMode])

      // 进入学习模式时读取模型服务配置（不调用模型），离开后复位。
      useEffect(() => {
        if (!isStudy) {
          configToken.current += 1
          setStudyConfig(null)
          setStudyConfigState('idle')
          setStudyConfigError('')
          return
        }
        if (!chapterReady || studyConfigState !== 'idle') return
        fetchStudyConfig()
      }, [isStudy, chapterReady, studyConfigState, no])

      // 章节数据到达后恢复阅读位置：跳转命中优先，其次上次停留比例，否则回到章首。
      // 用 layout effect 在首次绘制前完成定位，避免用户/测试随后主动滚动时被异步回调覆盖。
      useLayoutEffect(() => {
        if (!data || data.error) return
        const key = `${id}:${no}`
        if (appliedChapterRef.current === key) return
        appliedChapterRef.current = key
        const el = scrollerRef.current
        if (!el) return
        if (activeJump && activeJump.length > 0) {
          const mark = el.querySelector('[data-readkit-hit]')
          if (mark) {
            const view = el.getBoundingClientRect()
            const rect = mark.getBoundingClientRect()
            const delta = rect.top - view.top
            el.scrollTop = Math.max(0,
              el.scrollTop + delta - Math.max(0, el.clientHeight - rect.height) / 2)
          }
          return
        }
        if (activeJump && activeJump.offset >= 0 && text.length > 0) {
          const max = Math.max(0, el.scrollHeight - el.clientHeight)
          const ratio = Math.max(0, Math.min(1, activeJump.offset / text.length))
          el.scrollTop = ratio * max
          return
        }
        restoreReadingPosition(el, history.state.positions[no], effectiveMode)
      }, [data, id, no, activeJump, text])

      // 切换阅读模式/方向/生成结果时保持阅读位置（保持同一滚动偏移，超出新内容时贴底）。
      useLayoutEffect(() => {
        if (pendingScroll.current === null) return
        const target = pendingScroll.current
        pendingScroll.current = null
        if (!aliveRef.current) return
        const el = scrollerRef.current
        if (!el) return
        const max = Math.max(0, el.scrollHeight - el.clientHeight)
        el.scrollTop = Math.min(Math.max(0, target), max)
      }, [readingMode, studyResults])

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

      // 键盘：Esc 先关弹窗/查词，再退出沉浸；←/→ 翻章（输入或弹窗聚焦时不触发）。
      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.isComposing) return
          const themePopoverOpen = typeof document !== 'undefined'
            && Boolean(document.querySelector('[data-readkit-theme-popover]'))
          if (event.key === 'Escape') {
            if (askOpen) {
              event.preventDefault()
              event.stopPropagation()
              closeAsk()
              return
            }
            if (lookup) {
              event.preventDefault()
              event.stopPropagation()
              closeLookup()
              return
            }
            if (themePopoverOpen) return
            if (immersive) {
              event.preventDefault()
              event.stopPropagation()
              if (typeof onExitImmersive === 'function') onExitImmersive()
            }
            return
          }
          if (askOpen || lookup || themePopoverOpen) return
          if (event.metaKey || event.ctrlKey || event.altKey) return
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          const target = event.target
          const tag = target && typeof target.tagName === 'string' ? target.tagName.toLowerCase() : ''
          if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return
          if (typeof document !== 'undefined' && document.querySelector('[data-readkit-ask-popup]')) return
          if (event.key === 'ArrowLeft') {
            if (!prevChapter) return
            event.preventDefault()
            event.stopPropagation()
            if (typeof onSwitchChapter === 'function') onSwitchChapter(prevChapter.no)
          } else {
            if (!nextChapter) return
            event.preventDefault()
            event.stopPropagation()
            if (typeof onSwitchChapter === 'function') onSwitchChapter(nextChapter.no)
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [askOpen, lookup, immersive, prevChapter, nextChapter, no])

      // ---------------------------------------------------------- 内容渲染
      const highlight = activeJump && activeJump.length > 0 && text.length > 0 && effectiveMode === 'original'
        ? (() => {
            const start = Math.max(0, Math.min(text.length, Math.round(Number(activeJump.offset) || 0)))
            const end = Math.min(text.length, start + Math.max(0, Math.round(Number(activeJump.length) || 0)))
            return start < end ? { start, end } : null
          })()
        : null
      const paragraphs = React.useMemo(() => splitParagraphs(text), [text])

      const opener = data && !data.error
        ? h('header', { className: 'rk-opener' },
            h('div', { className: 'rk-opener-meta' },
              h('span', { className: 'rk-chapter-no' }, fill(t('chapter.label'), { no })),
              chapterPages
                ? h('span', { 'data-readkit-chapter-pages': '' },
                    fill(t('chapter.pages'), { pages: chapterPages }))
                : null,
              chapterChars > 0
                ? h('span', null, fill(t('chapter.words'), { chars: String(chapterChars) }))
                : null,
              translationStatus ? h('span', null, translationStatus) : null,
            ),
            h('h1', { className: 'rk-opener-title' }, title || bookTitle),
          )
        : null

      const alignWarning = hasTranslation && translation.aligned === false
        ? h('div', { 'data-readkit-align-warning': '', className: 'rk-paper-note rk-paper-note-warn', role: 'status' },
            t('warning.aligned'))
        : null
      const staleWarning = hasTranslation && translation.stale === true
        ? h('div', { 'data-readkit-stale-warning': '', className: 'rk-paper-note rk-paper-note-warn', role: 'status' },
            t('warning.stale'))
        : null
      const translateCta = showTranslate
        ? h('div', { className: 'rk-cta rk-nonimmersive', 'data-readkit-translate-cta': '' },
            h('span', { className: 'rk-cta-text' },
              hasTranslation ? t('translate.staleHint') : t('translate.hint')),
            h('button', {
              type: 'button',
              className: 'rk-btn rk-btn-accent rk-btn-outline',
              'data-readkit-translate': '',
              disabled: translateJobRunning,
              'aria-busy': translateJobRunning ? true : undefined,
              title: t('translate.title'),
              onClick: () => {
                if (translateJobRunning) return
                if (typeof onStartTranslate === 'function') onStartTranslate(hasTranslation)
              },
            }, hasTranslation ? t('translate.retranslate') : t('translate.button')),
          )
        : null
      const bookmarkNotice = bookmarkError
        ? h('div', { className: 'rk-paper-note rk-paper-note-warn', role: 'alert' }, bookmarkError)
        : null

      const originalNode = () => h('div', {
        'data-readkit-original-text': '',
        className: 'rk-prose',
        onDoubleClick: event => handleTextSelection(event, 'dblclick'),
        onMouseUp: event => handleTextSelection(event, 'mouseup'),
      }, h(Paragraphs, { paragraphs, highlight }))

      let studyNode = null
      if (isStudy) {
        const resultStats = activeStudyResult?.stats && typeof activeStudyResult.stats === 'object'
          ? activeStudyResult.stats
          : null
        const resultMode = activeStudyResult?.mode === 'mixed'
          ? 'mixed'
          : activeStudyResult?.mode === 'annotate'
            ? 'annotate'
            : (studyModeName === 'mixed' ? 'mixed' : 'annotate')
        const resultDirection = activeStudyResult?.direction === 'en-zh'
          ? 'en-zh'
          : activeStudyResult?.direction === 'zh-en'
            ? 'zh-en'
            : studyDirection
        let statsText = ''
        if (activeStudyResult) {
          if (!resultStats) {
            statsText = t('study.stats.none')
          } else if (resultMode === 'mixed' && resultDirection === 'en-zh') {
            statsText = fill(t('study.stats.mixedEnZh'), {
              replacements: resultStats.replacements ?? 0,
              replacedWords: resultStats.replacedWords ?? 0,
              totalWords: resultStats.totalWords ?? 0,
              coverage: resultStats.coverage ?? 0,
            })
          } else if (resultMode === 'mixed') {
            statsText = fill(t('study.stats.mixed'), {
              replacements: resultStats.replacements ?? 0,
              replacedZhChars: resultStats.replacedZhChars ?? 0,
              totalZhChars: resultStats.totalZhChars ?? 0,
              coverage: resultStats.coverage ?? 0,
            })
          } else {
            statsText = fill(t('study.stats.annotate'), {
              replacements: resultStats.replacements ?? 0,
              words: resultStats.words ?? 0,
              coverage: resultStats.coverage ?? 0,
            })
          }
          if (resultStats && Number(resultStats.fallbackBlocks) > 0) {
            statsText += ` · ${fill(t('study.stats.fallback'), { fallbackBlocks: Number(resultStats.fallbackBlocks) })}`
          }
        }
        const studyErrorText = studyConfigState === 'error' ? studyConfigError : (studyError || '')
        let generateTitle = t('study.generate')
        if (studyGenerating) generateTitle = t('study.generating')
        else if (studyConfigState === 'loading') generateTitle = t('study.configLoading')
        else if (studyConfigState === 'error') generateTitle = studyConfigError || t('study.configError')
        else if (studyConfigState === 'ready' && studyConfig && !studyConfig.llmAvailable) generateTitle = t('study.unavailable')
        const generateDisabled = !canGenerateStudy
        const bodyBlocks = activeStudyResult && Array.isArray(activeStudyResult.blocks)
          ? activeStudyResult.blocks
          : []
        studyNode = h('div', { className: 'rk-study', 'data-readkit-study': '' },
          h('div', { className: 'rk-study-head' },
            h('span', { className: 'rk-study-title' }, t('study.title')),
            activeStudyResult && activeStudyResult.title
              ? h('span', { className: 'rk-study-title' }, String(activeStudyResult.title))
              : null,
            h('button', {
              type: 'button',
              className: 'rk-btn',
              'data-readkit-study-close': '',
              onClick: () => selectReadingMode('original'),
            }, t('study.close')),
          ),
          h('div', { className: 'rk-study-tools' },
            h('label', { className: 'rk-field' },
              h('span', { className: 'rk-field-label' }, t('study.level')),
              h('select', {
                className: 'rk-select',
                'data-readkit-study-level': '',
                'aria-label': t('study.level'),
                value: studyLevel,
                onChange: (event) => setStudyLevel(event.target.value),
              }, STUDY_LEVELS.map(level => h('option', { key: level, value: level },
                t(`study.level.${level}`))))),
            h('label', { className: 'rk-field' },
              h('span', { className: 'rk-field-label' }, t('study.ratio')),
              h('input', {
                type: 'range',
                className: 'rk-range',
                'data-readkit-study-ratio': '',
                min: 5,
                max: 30,
                step: 1,
                value: studyRatio,
                disabled: studyModeName !== 'mixed',
                'aria-label': t('study.ratio'),
                title: t('study.ratioHint'),
                onChange: (event) => setStudyRatio(event.target.value),
              }),
              h('span', { className: 'rk-field-label' }, `${studyRatio}%`)),
            h('button', {
              type: 'button',
              className: 'rk-btn rk-btn-accent rk-btn-outline',
              'data-readkit-study-generate': '',
              disabled: generateDisabled,
              'aria-busy': studyGenerating ? true : undefined,
              title: generateDisabled ? generateTitle : t('study.generate'),
              onClick: generateStudy,
            }, studyGenerating ? t('study.generating') : t('study.generate')),
          ),
          studyConfigState === 'loading'
            ? h('div', { 'data-readkit-study-progress': '', className: 'rk-study-meta', role: 'status' },
                t('study.configLoading'))
            : null,
          studyConfigState === 'ready' && studyConfig && !studyConfig.llmAvailable
            ? h('div', { 'data-readkit-study-unavailable': '', className: 'rk-study-hint rk-paper-note-warn', role: 'status' },
                t('study.unavailable'))
            : null,
          studyGenerating
            ? h('div', { 'data-readkit-study-progress': '', className: 'rk-study-meta', role: 'status' },
                t('study.generating'))
            : null,
          studyErrorText
            ? h('div', { 'data-readkit-study-error': '', className: 'rk-paper-note rk-paper-note-warn', role: 'alert' },
                studyErrorText)
            : null,
          activeStudyResult && resultStats && Number(resultStats.fallbackBlocks) > 0
            ? h('div', { 'data-readkit-study-warning': '', className: 'rk-study-hint', role: 'status' },
                fill(t('study.warningFallback'), { count: Number(resultStats.fallbackBlocks) }))
            : null,
          activeStudyResult
            ? h('div', { 'data-readkit-study-stats': '', className: 'rk-study-meta' }, statsText)
            : null,
          !activeStudyResult && !studyGenerating
            ? h('div', { 'data-readkit-study-empty': '', className: 'rk-study-hint' }, t('study.empty'))
            : null,
          activeStudyResult
            ? h('div', { 'data-readkit-study-body': '', className: 'rk-study-body rk-prose' },
                bodyBlocks.map((block, blockIndex) => {
                  const tokens = parseMarkedText(block)
                  const plainBlock = plainTextOfTokens(tokens)
                  return h('p', { key: blockIndex },
                    tokens.map((token, tokenIndex) => (
                      token.type === 'mark'
                        ? h('button', {
                            key: tokenIndex,
                            type: 'button',
                            className: 'rk-mark',
                            'data-readkit-study-mark': '',
                            'data-word': token.visible,
                            'data-hint': token.hint,
                            title: token.hint,
                            'aria-label': `${token.visible} — ${token.hint}`,
                            onClick: () => {
                              if (resultMode === 'mixed' && resultDirection === 'en-zh') {
                                triggerLookup(token.hint, {
                                  force: true,
                                  gloss: token.visible,
                                  sentence: plainBlock,
                                })
                              } else {
                                triggerLookup(token.visible, {
                                  force: true,
                                  gloss: token.hint,
                                  sentence: plainBlock,
                                })
                              }
                            },
                          }, token.visible)
                        : h('span', { key: tokenIndex }, token.text)
                    )))
                }))
            : null,
        )
      }

      let contentNode = null
      if (!data) {
        contentNode = h('div', { className: 'rk-reader-empty' }, t('reader.loading'))
      } else if (data.error) {
        contentNode = h('div', { className: 'rk-reader-empty' },
          h('div', { role: 'alert' }, `${t('error')}: ${data.error}`),
          h('button', {
            type: 'button',
            className: 'rk-btn rk-btn-accent rk-btn-outline',
            style: { marginTop: 10 },
            onClick: refresh,
          }, t('common.retry')))
      } else if (effectiveMode === 'parallel' && canParallel) {
        contentNode = h(ParallelText, { sourceBlocks, translationBlocks })
      } else if (effectiveMode === 'zh' && hasTranslation) {
        contentNode = h(ChineseText, { translatedTitle, translationBlocks })
      } else if (isStudy) {
        contentNode = studyNode
      } else {
        contentNode = originalNode()
      }

      const endNav = data && !data.error
        ? h('div', { 'data-readkit-end-nav': '', className: 'rk-endnav' },
            h('div', { className: 'rk-end-label' }, t('reader.end')),
            h('button', {
              type: 'button', className: 'rk-btn rk-btn-outline', 'data-readkit-mark-read': '',
              'aria-pressed': completed, onClick: toggleCompleted,
            }, completed ? t('reading.undo') : t('reading.mark')),
            h('div', { className: 'rk-end-buttons' },
              h('button', {
                type: 'button',
                'data-readkit-end-prev': '',
                disabled: !prevChapter,
                'aria-disabled': prevChapter ? undefined : 'true',
                title: prevChapter?.title || t('reader.prev'),
                onClick: () => { if (prevChapter && typeof onSwitchChapter === 'function') onSwitchChapter(prevChapter.no) },
                className: 'rk-btn rk-btn-outline',
              }, h(Icon, { name: 'chevronLeft' }), t('reader.prev')),
              h('button', {
                type: 'button',
                'data-readkit-end-next': '',
                disabled: !nextChapter,
                'aria-disabled': nextChapter ? undefined : 'true',
                title: nextChapter?.title || t('reader.next'),
                onClick: () => { if (nextChapter && typeof onSwitchChapter === 'function') onSwitchChapter(nextChapter.no) },
                className: 'rk-btn rk-btn-outline',
              }, t('reader.next'), h(Icon, { name: 'chevronRight' })),
            ),
            chapterPosition ? h('div', { className: 'rk-end-pos' }, chapterPosition) : null,
          )
        : null

      // ---------------------------------------------------------- 顶栏 / 模式 rail / 动作区
      const topBar = h('div', { className: 'rk-bar rk-reader-bar' },
        h(BackButton, {
          label: t('reader.back'),
          title: t('reader.backTitle'),
          onClick: onBack,
          'data-readkit-back': '',
        }),
        h('div', { className: 'rk-bar-context' },
          h('span', { className: 'rk-bar-title', title: title || bookTitle }, title || bookTitle),
          chapterPosition ? h('span', { className: 'rk-bar-meta' }, chapterPosition) : null,
        ),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-iconbtn',
          'data-readkit-prev': '',
          disabled: !prevChapter,
          'aria-disabled': prevChapter ? undefined : 'true',
          title: prevChapter?.title || t('reader.prev'),
          'aria-label': prevChapter?.title || t('reader.prev'),
          onClick: () => { if (prevChapter && typeof onSwitchChapter === 'function') onSwitchChapter(prevChapter.no) },
        }, h(Icon, { name: 'chevronLeft' })),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-iconbtn',
          'data-readkit-next': '',
          disabled: !nextChapter,
          'aria-disabled': nextChapter ? undefined : 'true',
          title: nextChapter?.title || t('reader.next'),
          'aria-label': nextChapter?.title || t('reader.next'),
          onClick: () => { if (nextChapter && typeof onSwitchChapter === 'function') onSwitchChapter(nextChapter.no) },
        }, h(Icon, { name: 'chevronRight' })),
        effectiveMode === 'original' && data && !data.error
          ? h('button', {
              type: 'button',
              className: 'rk-btn rk-nonimmersive',
              'data-readkit-bookmark-toggle': '',
              'aria-pressed': bookmarked ? 'true' : 'false',
              'aria-busy': bookmarkBusy ? true : undefined,
              disabled: bookmarkBusy,
              title: bookmarked ? t('bookmark.removeTitle') : t('bookmark.addTitle'),
              'aria-label': bookmarked ? t('bookmark.removeTitle') : t('bookmark.addTitle'),
              onClick: toggleBookmark,
            }, h(Icon, { name: bookmarked ? 'bookmarkFilled' : 'bookmark' }),
              h('span', { className: 'rk-btn-label' }, bookmarked ? t('bookmark.remove') : t('bookmark.add')))
          : null,
        appearanceMenu || null,
        h('button', {
          type: 'button',
          className: 'rk-btn rk-immersive',
          'data-readkit-immersive': '',
          'aria-pressed': immersive ? 'true' : 'false',
          disabled: !canImmersive,
          title: canImmersive
            ? (immersive ? t('immersive.exit') : t('immersive.enter'))
            : t('immersive.unavailable'),
          'aria-label': canImmersive
            ? (immersive ? t('immersive.exit') : t('immersive.enter'))
            : t('immersive.unavailable'),
          onClick: () => {
            if (!canImmersive) return
            if (typeof onToggleImmersive === 'function') onToggleImmersive()
          },
        }, h(Icon, { name: immersive ? 'collapse' : 'expand' }),
          h('span', { className: 'rk-btn-label rk-immersive-label' },
            immersive ? t('immersive.exit') : t('immersive.enter'))),
      )

      const modeRail = h(ReadingModes, {
        t, safeMode, available, modeReasons, selectReadingMode, immersive,
      })

      const illustrationAction = data && !data.error
        ? (currentEdition
            ? h('button', {
                type: 'button',
                className: 'rk-btn rk-btn-outline',
                'data-readkit-open-illustration': '',
                title: t('illustration.openTitle'),
                onClick: () => {
                  if (typeof onOpenIllustration === 'function') onOpenIllustration(currentEdition)
                },
              }, h(Icon, { name: 'image' }), t('illustration.open'))
            : h('button', {
                type: 'button',
                className: 'rk-btn rk-btn-outline',
                'data-readkit-generate-illustration': '',
                // 列表还没读到时先占位（禁用）；有 ready 版本会随即换成“看插图本”。
                disabled: !editionsLoaded || illustrateJobRunning,
                'aria-busy': illustrateJobRunning ? true : undefined,
                title: editionsLoaded ? t('illustration.generateTitle') : t('illustration.loading'),
                onClick: () => {
                  if (!editionsLoaded || illustrateJobRunning) return
                  if (typeof onStartIllustrate === 'function') onStartIllustrate()
                },
              }, h(Icon, { name: 'image' }),
                illustrateJobRunning ? t('illustration.generate') : t('illustration.generate')))
        : null

      const actionStrip = h('div', {
        className: 'rk-actions',
        'data-readkit-reader-actions': '',
        role: 'group',
        'aria-label': t('reader.actions'),
      },
        h('button', {
          type: 'button',
          ref: askButtonRef,
          className: 'rk-btn rk-btn-accent rk-btn-outline',
          'data-readkit-ask': '',
          disabled: !chapterReady,
          title: !chapterReady ? t('reader.loading') : t('ask.title'),
          onClick: openAsk,
        }, h(Icon, { name: 'ask' }), t('ask.button')),
        illustrationAction,
        h('span', { className: 'rk-actions-spacer' }),
        h('button', {
          type: 'button',
          className: 'rk-btn rk-nonimmersive',
          'data-readkit-refresh': '',
          title: t('refresh.title'),
          onClick: refresh,
        }, h(Icon, { name: 'refresh' }), t('refresh.button')),
      )

      const lookupNode = lookup
        ? h('div', {
            'data-readkit-lookup': '',
            role: 'dialog',
            'aria-label': t('lookup.title'),
            className: 'rk-lookup',
          },
            h('div', { className: 'rk-lookup-head' },
              h('strong', { 'data-readkit-lookup-word': '', className: 'rk-lookup-word' },
                lookup.entry?.word || lookup.word || ''),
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
                    h('span', { 'data-readkit-lookup-phonetic': '' }, lookup.entry?.phonetic ?? ''),
                    h('span', { 'data-readkit-lookup-pos': '' }, lookup.entry?.pos ?? ''),
                  ),
                  h('div', { 'data-readkit-lookup-meaning': '', className: 'rk-lookup-meaning' },
                    lookup.entry?.meaning_zh ?? ''),
                  h('div', { className: 'rk-lookup-label' }, t('lookup.example')),
                  h('div', { 'data-readkit-lookup-example': '', className: 'rk-lookup-example' },
                    lookup.entry?.example_en ?? ''),
                  h('div', { 'data-readkit-lookup-example-zh': '', className: 'rk-lookup-example-zh' },
                    lookup.entry?.example_zh ?? ''),
                  lookup.entry?.mnemonic
                    ? h('div', { className: 'rk-lookup-label' }, t('lookup.mnemonic'))
                    : null,
                  lookup.entry?.mnemonic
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
                      onClick: () => { speakWord(lookup.entry?.word || lookup.word) },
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

      return h('div', { className: 'rk-view rk-reader' },
        topBar,
        modeRail,
        actionStrip,
        translateJob
          ? h(JobStrip, {
              t,
              type: 'translate',
              job: translateJob,
              onCancel: onCancelJob,
              onDismiss: onDismissJob,
              onRetry: onRetryJob,
            })
          : null,
        illustrateJob
          ? h(JobStrip, {
              t,
              type: 'illustrate',
              job: illustrateJob,
              onCancel: onCancelJob,
              onDismiss: onDismissJob,
              onRetry: onRetryJob,
            })
          : null,
        h('div', {
          className: 'rk-scroll rk-paper',
          ref: scrollerRef,
          onScroll: handleScroll,
          'data-readkit-scroll': '',
        },
          h('div', { className: 'rk-page' },
            opener,
            alignWarning,
            staleWarning,
            bookmarkNotice,
            translateCta,
            contentNode,
            endNav,
          ),
        ),
        lookupNode,
        askSheetNode,
      )
    }

    /** 顶层单面板：视图栈 + 面板内任务的轮询与沉浸阅读状态。 */
    function ReadkitPanel({ t, sidebarRight }) {
      const [frames, setFrames] = useState(() => [{ view: 'shelf' }])
      const current = frames[frames.length - 1]
      const [chapterRefresh, setChapterRefresh] = useState(0)
      const [jobs, setJobs] = useState({ translate: null, illustrate: null })
      const [immersive, setImmersive] = useState(false)
      const [themeChoice, setThemeChoice] = useState(storedTheme)
      const [fontSize, setFontSize] = useState(() => storedStep('readkit.fontScale', FONT_SCALE_STEPS))
      const [paragraphGap, setParagraphGap] = useState(() => storedStep('readkit.paragraphGap', PARAGRAPH_GAP_STEPS))
      const hostDark = useHostDark()
      const theme = themeChoice || (hostDark ? 'night' : 'paper')
      const chooseTheme = useCallback((value) => {
        if (!THEME_VALUES.includes(value)) return
        setThemeChoice(value)
        writeStorage('readkit.theme', value)
      }, [])
      const chooseFontSize = useCallback((next) => {
        const index = Math.max(0, Math.min(FONT_SCALE_STEPS.length - 1, Number(next)))
        setFontSize(index)
        writeStorage('readkit.fontScale', FONT_SCALE_STEPS[index])
      }, [])
      const chooseParagraphGap = useCallback((next) => {
        const index = Math.max(0, Math.min(PARAGRAPH_GAP_STEPS.length - 1, Number(next)))
        setParagraphGap(index)
        writeStorage('readkit.paragraphGap', PARAGRAPH_GAP_STEPS[index])
      }, [])
      const framesRef = useRef(frames)
      const jobsRef = useRef(jobs)
      const viewRef = useRef(current)
      const histories = useRef(new Map())
      const [readingWarning, setReadingWarning] = useState('')
      const timersRef = useRef({ translate: null, illustrate: null })
      const jobTokensRef = useRef({ translate: 0, illustrate: 0 })
      const aliveRef = useRef(true)
      const immersiveRef = useRef(immersive)
      const prevViewRef = useRef(current.view)
      framesRef.current = frames
      jobsRef.current = jobs
      viewRef.current = current
      immersiveRef.current = immersive

      // ---------------------------------------------------------- 导航
      function pushFrame(frame) {
        setFrames(previous => [...previous, frame])
      }

      function goBack() {
        setFrames(previous => (previous.length > 1 ? previous.slice(0, -1) : previous))
      }

      function openBook(book, no) {
        const frame = { view: 'book', bookId: book.id, history: book.history, historyKey: book.readingKey || book.id }
        setFrames(previous => no
          ? [...previous, frame, { ...frame, view: 'reader', no, jump: null }]
          : [...previous, frame])
      }

      function openChapter(bookId, no, jump) {
        pushFrame({ ...current, view: 'reader', bookId, no, jump: jump || null })
      }

      function switchChapter(no) {
        if (!current || current.view !== 'reader') return
        setFrames(previous => {
          const next = previous.slice()
          const top = next[next.length - 1]
          if (!top || top.view !== 'reader') return previous
          next[next.length - 1] = { ...top, no, jump: null }
          return next
        })
      }

      function openIllustration(edition) {
        if (!current || current.view !== 'reader') return
        pushFrame({
          view: 'illustration',
          bookId: current.bookId,
          no: current.no,
          edition,
        })
      }

      function readerSession() {
        const sessions = current.history.sessions
        if (!sessions.has(current.no)) sessions.set(current.no, {})
        return sessions.get(current.no)
      }

      // ---------------------------------------------------------- 沉浸阅读
      const canImmersive = Boolean(sidebarRight
        && typeof sidebarRight.enterFullscreen === 'function'
        && typeof sidebarRight.exitFullscreen === 'function')
      const readFullscreen = useCallback(() => {
        try {
          if (sidebarRight && typeof sidebarRight.isFullscreen === 'function') {
            const value = sidebarRight.isFullscreen()
            if (typeof value === 'boolean') return value
          }
        } catch { /* ignore */ }
        return undefined
      }, [sidebarRight])
      const syncImmersive = useCallback((fallback) => {
        const value = readFullscreen()
        if (typeof value === 'boolean') {
          immersiveRef.current = value
          setImmersive(value)
        } else if (typeof fallback === 'boolean') {
          immersiveRef.current = fallback
          setImmersive(fallback)
        }
      }, [readFullscreen])

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          stopPolling('translate')
          stopPolling('illustrate')
          jobTokensRef.current.translate += 1
          jobTokensRef.current.illustrate += 1
        }
      }, [])

      useEffect(() => {
        syncImmersive()
        if (typeof window === 'undefined') return undefined
        const onResize = () => syncImmersive()
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [syncImmersive])

      // 离开阅读器时如果仍处于全屏，则退出全屏（返回目录/书架/插图本都一样）。
      useEffect(() => {
        const previous = prevViewRef.current
        prevViewRef.current = current.view
        if (previous === 'reader' && current.view !== 'reader') {
          const state = readFullscreen()
          if (state === true || (state === undefined && immersiveRef.current)) {
            try {
              const value = sidebarRight && typeof sidebarRight.exitFullscreen === 'function'
                ? sidebarRight.exitFullscreen()
                : undefined
              if (value && typeof value.then === 'function') Promise.resolve(value).catch(() => {})
            } catch { /* ignore */ }
            immersiveRef.current = false
            setImmersive(false)
          }
        }
      }, [current.view, sidebarRight, readFullscreen])

      function toggleImmersive() {
        if (!canImmersive) return
        const intended = !immersiveRef.current
        try {
          const value = intended
            ? sidebarRight.enterFullscreen()
            : sidebarRight.exitFullscreen()
          immersiveRef.current = intended
          setImmersive(intended)
          const resync = () => { if (aliveRef.current) syncImmersive(intended) }
          if (value && typeof value.then === 'function') {
            Promise.resolve(value).then(resync, resync)
          }
          nextFrame(resync)
        } catch {
          syncImmersive(!intended)
        }
      }

      function exitImmersive() {
        if (!canImmersive) return
        try {
          const value = sidebarRight.exitFullscreen()
          immersiveRef.current = false
          setImmersive(false)
          const resync = () => { if (aliveRef.current) syncImmersive(false) }
          if (value && typeof value.then === 'function') {
            Promise.resolve(value).then(resync, resync)
          }
          nextFrame(resync)
        } catch { /* ignore */ }
      }

      // ---------------------------------------------------------- 面板内任务（翻译 / 插图本）
      function stopPolling(type) {
        const handle = timersRef.current[type]
        if (handle !== null && handle !== undefined) {
          clearTimeout(handle)
          timersRef.current[type] = null
        }
      }

      async function startStudioJob(type, options) {
        const bookId = options.bookId
        const no = options.no
        const params = type === 'translate'
          ? { bookId, no, force: Boolean(options.force) }
          : { bookId, no, mode: options.mode || 'story', style: options.style || 'deco-silhouette' }
        const token = ++jobTokensRef.current[type]
        stopPolling(type)
        const base = {
          type,
          key: `${bookId}:${no}`,
          bookId,
          no,
          jobId: '',
          status: 'starting',
          stage: 'queued',
          done: 0,
          total: 0,
          message: '',
          error: null,
          result: null,
          params,
        }
        setJobs(previous => ({ ...previous, [type]: base }))
        try {
          const body = type === 'translate'
            ? { id: bookId, no, force: params.force }
            : { id: bookId, no, mode: params.mode, style: params.style }
          const response = await fetch(`${STUDIO_BASE}?action=${type}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const data = await response.json().catch(() => null)
          if (!aliveRef.current || jobTokensRef.current[type] !== token) return
          if (!response.ok || !data?.ok || !data?.jobId) {
            const message = data && typeof data.error === 'string' && data.error.trim()
              ? data.error.trim()
              : t('job.startFailed')
            throw new Error(message)
          }
          setJobs(previous => (previous[type]
            ? {
                ...previous,
                [type]: {
                  ...previous[type],
                  jobId: data.jobId,
                  status: 'running',
                  stage: 'queued',
                },
              }
            : previous))
          schedulePoll(type, data.jobId, token)
        } catch (error) {
          if (!aliveRef.current || jobTokensRef.current[type] !== token) return
          setJobs(previous => (previous[type]
            ? {
                ...previous,
                [type]: {
                  ...previous[type],
                  status: 'error',
                  stage: 'error',
                  error: readableError(t, error, 'job.startFailed'),
                },
              }
            : previous))
        }
      }

      function schedulePoll(type, jobId, token) {
        stopPolling(type)
        timersRef.current[type] = setTimeout(() => {
          timersRef.current[type] = null
          if (!aliveRef.current || jobTokensRef.current[type] !== token) return
          pollStudioJob(type, jobId, token)
        }, 500)
      }

      async function pollStudioJob(type, jobId, token) {
        try {
          const response = await fetch(`${STUDIO_BASE}?action=job&id=${encodeURIComponent(jobId)}`, {
            cache: 'no-store',
          })
          const data = await response.json().catch(() => null)
          if (!aliveRef.current || jobTokensRef.current[type] !== token) return
          if (!response.ok || !data?.ok || !data?.job) {
            const message = data && typeof data.error === 'string' && data.error.trim()
              ? data.error.trim()
              : t('job.notFound')
            throw new Error(message)
          }
          const job = data.job
          const status = typeof job.status === 'string' ? job.status : 'running'
          const patch = {
            status,
            stage: typeof job.stage === 'string' ? job.stage : '',
            done: Number.isFinite(Number(job.done)) ? Number(job.done) : 0,
            total: Number.isFinite(Number(job.total)) ? Number(job.total) : 0,
            message: typeof job.message === 'string' ? job.message : '',
            error: job.error ? String(job.error) : null,
            result: job.result && typeof job.result === 'object' ? job.result : null,
          }
          setJobs(previous => (previous[type]
            ? { ...previous, [type]: { ...previous[type], ...patch } }
            : previous))
          if (status === 'running' || status === 'queued' || status === 'starting' || status === 'pending') {
            schedulePoll(type, jobId, token)
            return
          }
          finishStudioJob(type, job)
        } catch (error) {
          if (!aliveRef.current || jobTokensRef.current[type] !== token) return
          setJobs(previous => (previous[type]
            ? {
                ...previous,
                [type]: {
                  ...previous[type],
                  status: 'error',
                  stage: 'error',
                  error: readableError(t, error, 'job.pollFailed'),
                },
              }
            : previous))
        }
      }

      function finishStudioJob(type, job) {
        const status = typeof job?.status === 'string' ? job.status : ''
        if (status === 'done') {
          if (type === 'translate') {
            setChapterRefresh(value => value + 1)
          } else if (type === 'illustrate') {
            handleIllustrationReady(type, job)
          }
        } else if (status === 'error') {
          const message = typeof job?.error === 'string' && job.error.trim()
            ? job.error.trim()
            : t('job.failed')
          setJobs(previous => (previous[type]
            ? { ...previous, [type]: { ...previous[type], error: message } }
            : previous))
        }
      }

      async function handleIllustrationReady(type, job) {
        const record = jobsRef.current[type]
        const result = job && job.result && typeof job.result === 'object' ? job.result : null
        if (!record || !result) return
        const bookId = record.bookId
        const no = record.no
        let edition = null
        try {
          const response = await fetch(`/readkit/api/illustrated?id=${encodeURIComponent(bookId)}`)
          const data = await response.json().catch(() => null)
          const list = Array.isArray(data?.editions) ? data.editions : []
          edition = list.find(item => (
            item
            && (item.status === undefined || item.status === 'ready')
            && String(item.edition) === String(result.edition)
          )) || null
        } catch { /* 列表读取失败时用任务结果拼出查看地址 */ }
        if (!edition && result.edition) {
          edition = {
            id: bookId,
            chapterNo: no,
            edition: result.edition,
            title: result.title || '',
            status: 'ready',
            url: `/readkit/editions?id=${encodeURIComponent(bookId)}&edition=${encodeURIComponent(result.edition)}`,
          }
        }
        if (!edition) return
        if (!aliveRef.current) return
        setChapterRefresh(value => value + 1)
        const view = viewRef.current
        if (view && view.view === 'reader' && view.bookId === bookId && Number(view.no) === Number(no)) {
          setFrames(previous => {
            const top = previous[previous.length - 1]
            if (!top || top.view !== 'reader' || top.bookId !== bookId || Number(top.no) !== Number(no)) {
              return previous
            }
            return [...previous, { view: 'illustration', bookId, no, edition }]
          })
        }
      }

      async function cancelJob(type) {
        const record = jobsRef.current[type]
        if (!record || !record.jobId) return
        if (record.status !== 'running' && record.status !== 'starting') return
        try {
          const response = await fetch(`${STUDIO_BASE}?action=cancel`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: record.jobId, jobId: record.jobId }),
          })
          const data = await response.json().catch(() => null)
          if (!aliveRef.current) return
          if (!response.ok || !data?.ok) {
            const message = data && typeof data.error === 'string' && data.error.trim()
              ? data.error.trim()
              : t('job.cancelFailed')
            setJobs(previous => (previous[type]
              ? { ...previous, [type]: { ...previous[type], error: message } }
              : previous))
          }
        } catch (error) {
          if (!aliveRef.current) return
          setJobs(previous => (previous[type]
            ? {
                ...previous,
                [type]: {
                  ...previous[type],
                  error: readableError(t, error, 'job.cancelFailed'),
                },
              }
            : previous))
        }
      }

      function dismissJob(type) {
        jobTokensRef.current[type] += 1
        stopPolling(type)
        setJobs(previous => ({ ...previous, [type]: null }))
      }

      function retryJob(type) {
        const record = jobsRef.current[type]
        if (!record || !record.params) return
        startStudioJob(type, record.params)
      }

      function startTranslate(force) {
        if (!current || current.view !== 'reader') return
        startStudioJob('translate', {
          bookId: current.bookId,
          no: current.no,
          force: Boolean(force),
        })
      }

      function startIllustrate() {
        if (!current || current.view !== 'reader') return
        startStudioJob('illustrate', {
          bookId: current.bookId,
          no: current.no,
          mode: 'story',
          style: 'deco-silhouette',
        })
      }

      const appearanceMenu = h(AppearanceMenu, {
        t,
        theme,
        fontSize,
        paragraphGap,
        onSelectTheme: chooseTheme,
        onFontSize: chooseFontSize,
        onParagraphGap: chooseParagraphGap,
      })

      // ---------------------------------------------------------- 视图
      let viewNode = null
      if (current.view === 'book') {
        viewNode = h(BookView, {
          key: `book:${current.bookId}`,
          t,
          appearanceMenu,
          bookId: current.bookId,
          lastNo: current.history.state.last,
          history: current.history,
          onForget: () => {
            current.history.forget()
            histories.current.delete(current.historyKey)
          },
          onBack: goBack,
          onOpenChapter: (no, jump) => openChapter(current.bookId, no, jump),
        })
      } else if (current.view === 'reader') {
        viewNode = h(ReaderView, {
          key: `reader:${current.bookId}`,
          t,
          appearanceMenu,
          bookId: current.bookId,
          no: current.no,
          jump: current.jump || null,
          session: readerSession(),
          history: current.history,
          onBack: goBack,
          onSwitchChapter: switchChapter,
          onOpenIllustration: openIllustration,
          immersive,
          canImmersive,
          onToggleImmersive: toggleImmersive,
          onExitImmersive: exitImmersive,
          jobs,
          onStartTranslate: startTranslate,
          onStartIllustrate: startIllustrate,
          onCancelJob: cancelJob,
          onDismissJob: dismissJob,
          onRetryJob: retryJob,
          chapterRefresh,
        })
      } else if (current.view === 'illustration') {
        viewNode = h(IllustrationView, {
          key: `illustration:${current.bookId}:${current.no}:${current.edition?.edition || current.edition?.url || ''}`,
          t,
          edition: current.edition,
          onBack: goBack,
        })
      } else if (current.view === 'wordbook') {
        viewNode = h(WordbookView, { key: 'wordbook', t, onBack: goBack })
      } else if (current.view === 'review') {
        viewNode = h(ReviewView, { key: 'review', t, onBack: goBack })
      } else {
        viewNode = h(ShelfView, {
          key: 'shelf',
          t,
          appearanceMenu,
          histories: histories.current,
          onWarning: setReadingWarning,
          onOpenBook: openBook,
          onOpenWordbook: () => pushFrame({ view: 'wordbook' }),
          onOpenReview: () => pushFrame({ view: 'review' }),
        })
      }

      return h('div', {
        className: 'rk-root',
        'data-readkit-panel': '',
        'data-readkit-view': current.view,
        'data-readkit-immersive-state': immersive ? 'on' : 'off',
        'data-readkit-theme': theme,
        'data-readkit-font-scale': String(FONT_SCALE_STEPS[fontSize]),
        'data-readkit-paragraph-gap': String(PARAGRAPH_GAP_STEPS[paragraphGap]),
        style: {
          '--rk-font-scale': String(FONT_SCALE_STEPS[fontSize]),
          '--rk-para-gap': `${PARAGRAPH_GAP_STEPS[paragraphGap]}em`,
        },
      },
        h('style', null, CSS_TEXT),
        readingWarning ? h('div', { className: 'rk-warning', role: 'status', 'data-readkit-save-warning': '' },
          t(readingWarning)) : null,
        viewNode,
      )
    }

    const id = 'dsh-readkit'

    /** 字典兜底：locale 服务不可用时直接取中文。 */
    const fallbackText = (key) => (typeof dictionaries.zh[key] === 'string' ? dictionaries.zh[key] : key)

    /** 把启动进度报给 Host，便于在没有浏览器控制时定位失败点。 */
    const report = (step, message) => {
      const query = new URLSearchParams({
        step,
        ...(message === undefined ? {} : { msg: String(message).slice(0, 300) }),
      })
      try {
        fetch(`/readkit/api/report?${query}`).catch(() => {})
      } catch {
        // 报告本身不能影响插件
      }
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale'],
      apply(ctx) {
        report('module')
        // 解释语言跟随当前 UI locale：每次请求时通过宿主 locale 服务读取，不缓存初始值。
        readActiveLocale = () => ctx?.locale?.getLocale?.()?.active

        let t = fallbackText
        try {
          ctx.effect(() => ctx.locale.register(NS, dictionaries), 'readkit: locale')
          const bound = ctx.locale.bind(NS)
          t = (key) => {
            const value = bound(key)
            return typeof value === 'string' && value !== key ? value : fallbackText(key)
          }
          report('locale')
        } catch (error) {
          console.error('[readkit] locale registration failed', error)
          report('locale-failed', error?.message ?? error)
        }

        try {
          ctx.effect(() => ctx.sidebarRightTabs.register({
            id,
            kind: 'readkit-library',
            title: () => t('tab.title'),
            guide: [{
              id: 'open',
              order: 70,
              title: () => t('tab.title'),
              description: () => t('tab.description'),
            }],
          }), 'readkit: sidebar tab type')
          report('tabtype')
        } catch (error) {
          console.error('[readkit] tab type registration failed', error)
          report('tabtype-failed', error?.message ?? error)
        }

        try {
          ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: id,
            locale: NS,
          }, function ReadkitLibrary(_slot) {
            return h(ReadkitPanel, { t, sidebarRight: ctx.sidebarRight })
          }))
          report('slot')
        } catch (error) {
          console.error('[readkit] tab body registration failed', error)
          report('slot-failed', error?.message ?? error)
        }

        // 输入框下方的入口：点一下直接打开右侧栏的读书库。
        try {
          const OpenLibrary = () => {
            const [hover, setHover] = useState(false)
            return h('button', {
              type: 'button',
              title: t('tab.description'),
              'aria-label': t('tab.title'),
              onClick: () => {
                try {
                  ctx.sidebarRight.openTab('readkit-library')
                } catch (error) {
                  console.error('[readkit] openTab failed', error)
                  report('open-failed', error?.message ?? error)
                }
              },
              onMouseEnter: () => setHover(true),
              onMouseLeave: () => setHover(false),
              style: {
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                height: 26,
                padding: '0 10px',
                margin: '0 6px 6px',
                border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
                borderRadius: 13,
                background: hover
                  ? 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.05))'
                  : 'transparent',
                color: 'var(--dsw-alias-label-secondary, #555)',
                font: 'inherit',
                fontSize: 12,
                cursor: 'pointer',
              },
            }, h(Icon, { name: 'book', size: 14 }), h('span', null, t('tab.title')))
          }
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock',
            id: `${id}/open`,
            order: 40,
          }, OpenLibrary))
          report('dock')
        } catch (error) {
          console.error('[readkit] composer dock registration failed', error)
          report('dock-failed', error?.message ?? error)
        }
      },
    }
  },
})
