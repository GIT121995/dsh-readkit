/**
 * readkit — 右侧栏「读书库」面板（Client 端）。
 *
 * 书架上点一本书看章节与进度，点一章直接读原文。
 * 面板可直接添加本地书籍（POST 到 Host 入库），书架与原文取 /readkit/api/*。
 * 阅读原文不经过模型、不占上下文。
 */
window.__ModuleLoader__.load({
  id: 'dsh-readkit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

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
      OCR_USED: 'import.warnOcr',
    }
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) => (
      values[key] === undefined ? match : String(values[key])
    ))
    // 插图本版本名形如 05-v2；取最大版本号。
    const editionVersionOf = (edition) => {
      const match = /-v(\d+)$/i.exec(String(edition?.edition ?? ''))
      return match ? Number(match[1]) : 0
    }
    const joinPath = (base, name) => {
      const root = String(base ?? '').replace(/[\\/]+$/, '')
      const sep = root.includes('\\') ? '\\' : '/'
      return `${root}${sep}${name}`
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
    // 面板里章节正文的滚动容器可能是 Reader 自带的 body，也可能是外层书架 body。
    const findScrollContainer = (start) => {
      let el = start
      while (el && el !== document.documentElement && el !== document.body) {
        const style = getComputedStyle(el)
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll')
          && el.scrollHeight > el.clientHeight + 4) {
          return el
        }
        el = el.parentElement
      }
      return document.scrollingElement || document.documentElement
    }
    const scrollViewportOf = (scroller) => {
      if (!scroller || scroller === document.scrollingElement) {
        return { top: 0, bottom: window.innerHeight, height: window.innerHeight }
      }
      const rect = scroller.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom, height: rect.height }
    }
    const importErrorText = (t, status, data) => {
      if (status === 401 || status === 403) return t('import.errorUnauthorized')
      const key = ERROR_KEYS[String(data?.code ?? '')]
      return key ? t(key) : t('import.errorGeneric')
    }
    // locale 字典是扁平的点号键，与宿主其它插件一致。
    const dictionaries = {
      zh: {
        'tab.title': '读书库',
        'tab.description': '书架、原文/译文三模式阅读与插图本；可直接添加本地书籍',
        'shelf.empty': '书库是空的。点右上角“添加书籍”导入一本。',
        'shelf.loading': '读取书库…',
        'book.chapters': '章',
        'book.remove': '移除',
        'book.removing': '移除中…',
        'book.removeTitle': '从书库移除这本书（不删除原文件）',
        'book.removeConfirm': '从书库移除《{title}》？只会删除书库中的副本（含章节、译文、插图本、笔记等派生文件），不会删除原文件。',
        'book.removeFailed': '移除失败，请稍后重试。',
        'chapter.pages': '第 {pages} 页',
        'reader.back': '← 目录',
        'reader.loading': '读取原文…',
        'reader.prev': '上一章',
        'reader.next': '下一章',
        'reader.end': '本章完',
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
        'bookmark.add': '☆ 书签',
        'bookmark.remove': '★ 已加书签',
        'bookmark.addTitle': '加入书签',
        'bookmark.removeTitle': '移除书签',
        'bookmark.failed': '书签操作失败，请稍后重试。',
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
        'import.errorNoText': '没有提取到可读文字（可能是扫描版 PDF，且 OCR 未能识别）：请安装或切换 OCR 引擎——RapidOCR（pip install rapidocr onnxruntime）、macOS Apple Vision（pip install pyobjc-framework-Vision pyobjc-framework-Quartz）或系统 Tesseract，可用 READKIT_OCR_ENGINE 指定引擎或优先级链；也可用 readkit_pages 渲染页面转录为 Markdown 再导入。切出 0 章时会拒绝导入并清理空书目录。',
        'import.warnScanned': '疑似扫描版：几乎没有可提取的文字，当前只导入了极少量内容。扫描页需要先转写为文字再导入。',
        'import.warnLowText': '提取到的文字很少，可能是加密、图片版或提取失败。',
        'import.warnOcr': '已用 OCR 识别扫描页；识别结果可能有少量错误，建议对照原文。',
        'import.warnOther': '导入时出现提示，请检查书籍内容。',
        'ask.button': '问问 AI',
        'ask.busy': '打开中…',
        'ask.title': '新开一个对话，让 AI 帮读这一章',
        'ask.failed': '打开 AI 对话失败，请稍后重试。',
        'ask.unavailable': '暂时无法确定当前工作区或书库路径，请刷新页面后重试。',
        'ask.prompt': '请帮我读《{book}》的这一章（readkit 章节号 {no}，标题「{title}」）。\n书目录：{dir}\n请用 readkit 工具读取这一章原文（本章约 {chars} 字，内容长时可把 show 的 head 设得足够大或分段读），然后用通俗的话带我读：\n1. 用几句话概括这一章讲了什么；\n2. 梳理本章的核心内容、关键信息与逻辑关系（如果是故事，也说明人物与情节）；\n3. 指出值得注意的细节、伏笔、术语、难点或值得追问的地方。\n只依据原文，不确定的地方请直接说明。最后用一两句话告诉我这一章最值得记住的点。',
        'mode.original': '原文',
        'mode.parallel': '中外对照',
        'mode.zh': '纯中文翻译',
        'translate.button': '译成中文',
        'translate.busy': '打开中…',
        'translate.title': '新开一个对话，把这一章译成简体中文',
        'translate.notice': '已在新对话中开始翻译，完成后点“刷新”查看。',
        'translate.prompt': '请用 readkit-translate 技能把《{book}》的这一章译成简体中文并对齐落盘（readkit 章节号 {no}，标题「{title}」）。\n书目录：{dir}\n请先加载 readkit-translate 技能，用 readkit 工具读取这一章原文（约 {chars} 字；内容长时可把 show 的 head 设得足够大或分段读），再按要求翻译并用 readkit_translate 发布。译文首行写中文标题，段落与原文一一对应，不要改写原文。完成后告诉我章节号、标题、块数与译文路径。',
        'illustration.open': '看插图本',
        'illustration.generate': '做成插图本',
        'illustration.openTitle': '打开这一章的插图本',
        'illustration.generateTitle': '新开一个对话，为这一章制作插图本',
        'illustration.busy': '打开中…',
        'illustration.notice': '已在新对话中开始制作插图本，完成后点“刷新”查看。',
        'illustration.newtab': '在新标签打开',
        'illustration.back': '← 返回章节',
        'illustration.frameTitle': '插图本',
        'illustrate.prompt': '请用 readkit-illustrate 技能为《{book}》的这一章制作插图本（readkit 章节号 {no}，标题「{title}」）。\n书目录：{dir}\n请先加载 readkit-illustrate 技能。外文若无译文先翻译：如果这一章是外文且还没有就绪译文，先用 readkit-translate 技能翻译并发布；然后用 readkit 工具读取正文，按模板生成单文件 HTML 并通过 readkit_illustrate 发布。完成后告诉我版本号、标题与插图数。',
        'refresh.button': '刷新',
        'refresh.title': '重新读取章节与插图本列表',
        'generation.notice': '已在新对话中开始，完成后点“刷新”查看。',
        'warning.aligned': '译文段落与原文尚未对齐，暂不提供中外对照。',
        'warning.stale': '原文已变化，译文或插图本可能已过时。',
        'illustrated.mark': '已有插图本',
        'learning.study': '学习',
        'learning.studyTitle': '打开学习视图：难词注释或中英混读',
        'learning.wordbook': '生词本',
        'learning.review': '复习',
        'learning.close': '← 返回',
        'learning.closeTitle': '返回之前的内容',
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
        'study.close': '← 返回阅读',
        'study.empty': '选择模式、等级（和比例）后点“生成”，只在点击时请求模型。',
        'study.configLoading': '检查模型服务…',
        'study.unavailable': '模型服务不可用：当前无法生成学习内容。',
        'study.configError': '读取模型配置失败，请关闭后重新打开重试。',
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
        'lookup.speak': '🔊 发音',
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
        'review.done': '这一轮复习完了 🎉',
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
        'review.speak': '🔊 发音',
        'review.stats': '到期 {due} · 新词 {fresh} · 共 {total}',
        'review.finishedCount': '本轮完成 {count} 张',
        'error': '读取失败',
      },
      en: {
        'tab.title': 'Reading library',
        'tab.description': 'Bookshelf, original/translated modes and illustrated editions; add local books here',
        'shelf.empty': 'The library is empty. Use Add book above to import one.',
        'shelf.loading': 'Loading library…',
        'book.chapters': 'chapters',
        'book.remove': 'Remove',
        'book.removing': 'Removing…',
        'book.removeTitle': 'Remove this book from the library (the original file is kept)',
        'book.removeConfirm': 'Remove “{title}” from the library? Only the library copy (chapters, translations, illustrated editions, notes and other derived files) is deleted; the original file is not touched.',
        'book.removeFailed': 'Could not remove the book. Try again.',
        'chapter.pages': 'p. {pages}',
        'reader.back': '← Contents',
        'reader.loading': 'Loading text…',
        'reader.prev': 'Previous',
        'reader.next': 'Next',
        'reader.end': 'End of chapter',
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
        'bookmark.add': '☆ Bookmark',
        'bookmark.remove': '★ Bookmarked',
        'bookmark.addTitle': 'Add bookmark',
        'bookmark.removeTitle': 'Remove bookmark',
        'bookmark.failed': 'Bookmark action failed. Try again.',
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
        'import.errorNoText': 'No readable text could be extracted (the PDF may be scanned and OCR found no text). Install or switch an OCR engine: RapidOCR (pip install rapidocr onnxruntime), macOS Apple Vision (pip install pyobjc-framework-Vision pyobjc-framework-Quartz), or system Tesseract; use READKIT_OCR_ENGINE to choose an engine or a priority chain. Alternatively, render the pages with readkit_pages, transcribe them to Markdown, and import again. Imports that yield zero chapters are rejected and the empty book directory is removed.',
        'import.warnScanned': 'Likely a scanned PDF: almost no text could be extracted, so only a minimal amount was imported. Scanned pages need to be transcribed to text before importing.',
        'import.warnLowText': 'Very little text was extracted. The file may be encrypted, image-based, or failed to extract.',
        'import.warnOcr': 'Scanned pages were read with OCR; the text may contain a few recognition errors—check against the original.',
        'import.warnOther': 'The import returned a notice; check the book content.',
        'ask.button': 'Ask AI',
        'ask.busy': 'Opening…',
        'ask.title': 'Open a new conversation and ask AI to help read this chapter',
        'ask.failed': 'Could not open the AI conversation. Try again.',
        'ask.unavailable': 'The current workspace or library path is unavailable. Refresh the page and try again.',
        'ask.prompt': 'Help me read this chapter of “{book}” (readkit chapter {no}, titled “{title}”).\nBook directory: {dir}\nUse the readkit tool to read the chapter text (about {chars} characters; if it is long, set show’s head large enough or read it in parts), then walk me through it in plain language:\n1. Summarize what this chapter is about in a few sentences.\n2. Lay out the chapter’s core content, key information, and logic (for a story, cover the characters and plot as well).\n3. Point out notable details, foreshadowing, terms, difficult spots, or useful questions to explore.\nBase your answer only on the text, and state clearly when something is uncertain. Finish with one or two sentences on the one thing worth remembering from this chapter.',
        'mode.original': 'Original',
        'mode.parallel': 'Bilingual',
        'mode.zh': 'Chinese only',
        'translate.button': 'Translate to Chinese',
        'translate.busy': 'Opening…',
        'translate.title': 'Open a new conversation to translate this chapter into Simplified Chinese',
        'translate.notice': 'Started translating in a new conversation. Click Refresh when it finishes.',
        'translate.prompt': 'Use the readkit-translate skill to translate this chapter of “{book}” into Simplified Chinese and publish it aligned (readkit chapter {no}, titled “{title}”).\nBook directory: {dir}\nLoad the readkit-translate skill first, read the chapter with the readkit tool (about {chars} characters; if it is long, set show’s head large enough or read it in parts), translate it as the skill requires, and publish it with readkit_translate. Start the translation with a Chinese title line and keep paragraphs aligned one-to-one with the original; do not rewrite the original. When done, report the chapter number, title, block count, and translation path.',
        'illustration.open': 'View illustrated edition',
        'illustration.generate': 'Make illustrated edition',
        'illustration.openTitle': 'View the illustrated edition of this chapter',
        'illustration.generateTitle': 'Open a new conversation to make an illustrated edition of this chapter',
        'illustration.busy': 'Opening…',
        'illustration.notice': 'Started making the illustrated edition in a new conversation. Click Refresh when it finishes.',
        'illustration.newtab': 'Open in new tab',
        'illustration.back': '← Back to chapter',
        'illustration.frameTitle': 'Illustrated edition',
        'illustrate.prompt': 'Use the readkit-illustrate skill to make an illustrated edition of this chapter of “{book}” (readkit chapter {no}, titled “{title}”).\nBook directory: {dir}\nLoad the readkit-illustrate skill first. If the text is in a foreign language without a translation, translate it first: when this chapter is in a foreign language and has no published translation yet, translate and publish it with the readkit-translate skill before continuing. Then read the text with the readkit tool, build a single-file HTML edition from the templates, and publish it with readkit_illustrate. When done, report the edition, title, and figure count.',
        'refresh.button': 'Refresh',
        'refresh.title': 'Reload the chapter and the illustrated editions',
        'generation.notice': 'Started in a new conversation. Click Refresh when it finishes.',
        'warning.aligned': 'The translation is not paragraph-aligned with the original, so the bilingual view is unavailable.',
        'warning.stale': 'The original text has changed; the translation or illustrated edition may be out of date.',
        'illustrated.mark': 'Illustrated edition available',
        'learning.study': 'Study',
        'learning.studyTitle': 'Open the study view: word glosses or mixed Chinese-English',
        'learning.wordbook': 'Wordbook',
        'learning.review': 'Review',
        'learning.close': '← Back',
        'learning.closeTitle': 'Return to the previous view',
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
        'study.ratioHint': 'Used by mixed mode, 5-30',
        'study.generate': 'Generate',
        'study.generating': 'Generating…',
        'study.close': '← Back to reading',
        'study.empty': 'Pick a mode, level (and ratio), then click Generate. The model is only called when you click.',
        'study.configLoading': 'Checking the model service…',
        'study.unavailable': 'Model service unavailable: study content cannot be generated right now.',
        'study.configError': 'Could not read the model config. Close and reopen to retry.',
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
        'lookup.speak': '🔊 Pronounce',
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
        'review.done': 'Review round complete 🎉',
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
        'review.speak': '🔊 Pronounce',
        'review.stats': '{due} due · {fresh} new · {total} total',
        'review.finishedCount': 'Completed {count} cards this round',
        'error': 'Request failed',
      },
    }

    const styles = {
      root: {
        display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0,
        color: 'var(--dsw-alias-label-primary, #1a1a1a)',
        fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.6,
      },
      bar: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
        flexWrap: 'wrap', rowGap: 6,
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))', flex: '0 0 auto',
      },
      body: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 16 },
      row: {
        display: 'flex', alignItems: 'baseline', gap: 8, width: '100%',
        padding: '7px 10px', border: 'none', borderRadius: 6, background: 'none',
        color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
      },
      bookRow: { display: 'flex', alignItems: 'center', gap: 4 },
      bookRowMain: { flex: '1 1 auto', minWidth: 0, width: 'auto' },
      bookRemove: {
        flex: '0 0 auto', padding: '2px 8px',
        border: '1px solid var(--dsw-alias-state-error-primary, #d33)',
        borderRadius: 11, background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary, #d33)',
        font: 'inherit', fontSize: '0.88em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      title: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      meta: { flex: '0 0 auto', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      progress: {
        height: 3, borderRadius: 2, margin: '2px 10px 0',
        background: 'var(--dsw-alias-border-l2, rgba(0,0,0,.08))',
      },
      progressFill: { height: '100%', borderRadius: 2, background: 'var(--dsw-alias-state-business-primary, #2f6bff)' },
      text: {
        margin: 0, padding: '10px 14px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        fontFamily: 'inherit', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.8,
      },
      note: { padding: '16px 12px', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)' },
      error: {
        padding: '12px', color: 'var(--dsw-alias-state-error-primary, #d33)',
        overflowWrap: 'anywhere', wordBreak: 'break-word',
      },
      add: {
        flex: '0 0 auto', padding: '3px 10px', border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 13, background: 'transparent', color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer',
      },
      addBusy: { opacity: 0.55, cursor: 'default' },
      ask: {
        flex: '0 0 auto', padding: '2px 9px',
        border: '1px solid var(--dsw-alias-state-business-primary, #2f6bff)',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-state-business-primary, #2f6bff)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      askBusy: { opacity: 0.55, cursor: 'default' },
      navRow: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))', flex: '0 0 auto',
      },
      navButton: {
        flex: '0 0 auto', padding: '1px 8px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 11, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      navButtonOff: { opacity: 0.35, cursor: 'default' },
      navPosition: {
        flex: '1 1 auto', minWidth: 0, textAlign: 'center', whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
      },
      status: { padding: '8px 12px 0', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      warning: { padding: '8px 12px 0', color: 'var(--dsw-alias-state-warn-label, #dd8629)', fontSize: '0.92em' },
      back: { padding: '2px 6px' },
      searchBox: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        padding: '8px 12px 4px', flex: '0 0 auto',
      },
      searchInput: {
        flex: '1 1 120px', minWidth: 0, padding: '4px 8px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '0.92em',
      },
      searchButton: {
        flex: '0 0 auto', padding: '3px 10px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      searchResults: { paddingBottom: 4 },
      result: {
        display: 'block', width: '100%', padding: '6px 12px', border: 'none',
        borderRadius: 6, background: 'none', color: 'inherit', font: 'inherit',
        textAlign: 'left', cursor: 'pointer',
      },
      resultHead: { display: 'flex', alignItems: 'baseline', gap: 8 },
      resultTitle: {
        flex: '1 1 auto', minWidth: 0, overflow: 'hidden',
        textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      resultContext: {
        marginTop: 2, color: 'var(--dsw-alias-label-secondary, #555)',
        fontSize: '0.92em', wordBreak: 'break-word',
      },
      mark: {
        background: 'var(--dsw-alias-state-warn-bg, rgba(255, 208, 0, .35))',
        color: 'inherit', borderRadius: 2, padding: '0 1px',
      },
      bookmarks: {
        padding: '4px 8px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))',
      },
      sectionTitle: {
        display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px',
        color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '0.92em',
      },
      bookmarkRow: {
        display: 'block', width: '100%', padding: '5px 8px', border: 'none',
        borderRadius: 6, background: 'none', color: 'inherit', font: 'inherit',
        textAlign: 'left', cursor: 'pointer',
      },
      bookmarkHead: { display: 'flex', alignItems: 'baseline', gap: 8, width: '100%' },
      bookmarkExcerpt: {
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      },
      bookmarkEmpty: { padding: '4px 8px', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      endNav: {
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
        padding: '18px 14px 24px', marginTop: 8,
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))',
      },
      endLabel: { color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      endButtons: { display: 'flex', alignItems: 'center', gap: 10 },
      endPosition: { color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      hit: {
        background: 'var(--dsw-alias-state-warn-bg, rgba(255, 208, 0, .35))',
        color: 'inherit', borderRadius: 2, padding: '0 1px',
      },
      actionRow: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        padding: '0 12px 6px', flex: '0 0 auto',
      },
      modeGroup: { display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
      modeButton: {
        flex: '0 0 auto', padding: '2px 9px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      modeButtonActive: {
        // 覆盖完整的 border shorthand，避免与 modeButton 的 border 混用导致 React 开发版告警。
        border: '1px solid var(--dsw-alias-state-business-primary, #2f6bff)',
        background: 'var(--dsw-alias-state-business-primary, #2f6bff)',
        color: '#fff',
      },
      actionButton: {
        flex: '0 0 auto', padding: '2px 9px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      pair: {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
        gap: 10, padding: '8px 14px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.06))',
      },
      pairCol: {
        minWidth: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        fontFamily: 'inherit', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.8,
      },
      block: {
        margin: 0, padding: '8px 14px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        fontFamily: 'inherit', fontSize: 'var(--dsh-content-font-size-secondary, 13px)', lineHeight: 1.8,
      },
      zhTitle: {
        padding: '12px 14px 4px', fontWeight: 600, fontSize: '1.05em',
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      },
      notice: {
        padding: '6px 12px 0', color: 'var(--dsw-alias-label-secondary, #555)',
        fontSize: '0.92em', flex: '0 0 auto',
      },
      viewer: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' },
      viewerBar: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        padding: '8px 12px', flex: '0 0 auto',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))',
      },
      viewerTitle: {
        flex: '1 1 auto', minWidth: 0, overflow: 'hidden',
        textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-secondary, #555)',
      },
      newTabLink: {
        flex: '0 0 auto', color: 'var(--dsw-alias-state-business-primary, #2f6bff)',
        fontSize: '0.92em', textDecoration: 'none', whiteSpace: 'nowrap',
      },
      frame: {
        flex: '1 1 auto', width: '100%', minHeight: 320, border: 0,
        background: '#fff', display: 'block',
      },
      illustratedMark: {
        flex: '0 0 auto', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
      },
      // ---------------------------------------------------------- 学习层样式
      learningBody: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 16 },
      learningView: { padding: '6px 0 0' },
      learningHeader: {
        display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap',
        padding: '6px 12px 4px',
      },
      learningActions: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        padding: '2px 12px 8px',
      },
      linkButton: {
        flex: '0 0 auto', padding: '3px 10px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #555)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer',
        textDecoration: 'none', whiteSpace: 'nowrap',
      },
      wordItem: {
        display: 'flex', flexDirection: 'column', gap: 4,
        padding: '8px 12px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.06))',
      },
      wordHead: {
        display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap',
        minWidth: 0, wordBreak: 'break-word', overflowWrap: 'anywhere',
      },
      wordEn: { fontWeight: 600, wordBreak: 'break-word' },
      wordZh: {
        color: 'var(--dsw-alias-label-secondary, #555)', wordBreak: 'break-word',
        overflowWrap: 'anywhere',
      },
      wordExample: {
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
        wordBreak: 'break-word', overflowWrap: 'anywhere',
      },
      lookup: {
        position: 'fixed', right: 16, bottom: 16, zIndex: 30,
        width: 'min(340px, calc(100vw - 24px))', maxHeight: '60vh', overflowY: 'auto',
        padding: '10px 12px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-base, #fff)', color: 'inherit',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        boxShadow: '0 8px 24px rgba(0,0,0,.16)',
        wordBreak: 'break-word', overflowWrap: 'anywhere', fontSize: '0.95em',
      },
      lookupHead: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      lookupWord: {
        flex: '1 1 auto', minWidth: 0, fontSize: '1.05em', wordBreak: 'break-word',
      },
      lookupClose: {
        flex: '0 0 auto', padding: '0 4px', border: 'none', background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', font: 'inherit',
        fontSize: '1.1em', lineHeight: 1, cursor: 'pointer',
      },
      lookupRow: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
      lookupPhonetic: { color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '0.92em' },
      lookupPos: { color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em' },
      lookupMeaning: { marginTop: 4, fontWeight: 500 },
      lookupLabel: {
        marginTop: 8, color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.88em',
      },
      lookupExample: { marginTop: 2 },
      lookupExampleZh: { color: 'var(--dsw-alias-label-secondary, #555)' },
      lookupMnemonic: { marginTop: 6, color: 'var(--dsw-alias-label-secondary, #555)' },
      lookupActions: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8,
      },
      lookupLoading: {
        marginTop: 6, color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
      },
      studyView: { paddingBottom: 16 },
      studyBar: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        padding: '8px 12px 4px',
      },
      studyTitle: { flex: '1 1 auto', minWidth: 0 },
      studyControls: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        padding: '4px 12px 8px',
      },
      studyField: {
        display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', minWidth: 0,
      },
      select: {
        maxWidth: '100%', padding: '2px 6px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 8, background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '0.92em',
      },
      numberInput: {
        width: 64, padding: '2px 6px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 8, background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '0.92em',
      },
      inputOff: { opacity: 0.5 },
      studyGenerate: {
        flex: '0 0 auto', padding: '2px 9px',
        border: '1px solid var(--dsw-alias-state-business-primary, #2f6bff)',
        borderRadius: 12, background: 'transparent',
        color: 'var(--dsw-alias-state-business-primary, #2f6bff)',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer', whiteSpace: 'nowrap',
      },
      studyBody: { padding: '0 0 8px' },
      studyBlock: {
        margin: 0, padding: '8px 14px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        fontFamily: 'inherit', fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
        lineHeight: 1.8,
      },
      studyMark: {
        display: 'inline', margin: 0, padding: '0 1px',
        border: 'none', borderBottom: '1px dashed var(--dsw-alias-state-business-primary, #2f6bff)',
        borderRadius: 2, background: 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.04))',
        color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
        wordBreak: 'break-word',
      },
      reviewMeta: {
        padding: '2px 12px 6px', color: 'var(--dsw-alias-label-tertiary, #8a8a8a)',
        fontSize: '0.92em',
      },
      reviewFront: {
        padding: '14px 14px 4px', fontSize: '1.05em', lineHeight: 1.9,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere',
      },
      reviewBack: {
        display: 'flex', flexDirection: 'column', gap: 4,
        margin: '10px 12px', padding: '10px 12px', borderRadius: 8,
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.04))',
        wordBreak: 'break-word', overflowWrap: 'anywhere',
      },
      reviewWord: { fontSize: '1.05em', fontWeight: 600 },
      reviewZh: { color: 'var(--dsw-alias-label-secondary, #555)' },
      reviewExample: { color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '0.92em' },
      reviewMnemonic: {
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.92em',
      },
      reviewActions: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        padding: '4px 12px 10px',
      },
      gradeRow: {
        display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6,
      },
      gradeButton: {
        flex: '0 1 auto', display: 'inline-flex', alignItems: 'center', gap: 4,
        flexWrap: 'wrap', padding: '3px 9px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 12, background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '0.92em', cursor: 'pointer',
      },
      gradePreview: {
        color: 'var(--dsw-alias-label-tertiary, #8a8a8a)', fontSize: '0.88em',
      },
      reviewDone: {
        padding: '16px 12px', color: 'var(--dsw-alias-label-secondary, #555)',
        wordBreak: 'break-word',
      },
    }

    /** 一行可点击的书 / 章节。 */
    function Row({ onClick, children, extraStyle, chapterNo, current }) {
      const [hover, setHover] = useState(false)
      return h('button', {
        type: 'button',
        ...(chapterNo === undefined ? {} : { 'data-chapter': chapterNo }),
        ...(current ? { 'aria-current': 'true' } : {}),
        onClick,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        style: {
          ...styles.row,
          ...(hover ? { background: 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.05))' } : {}),
          ...extraStyle,
        },
      }, children)
    }

    /** 生词本视图：只在打开时读取 /readkit/api/learning?action=vocab。 */
    function WordbookView({ t }) {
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

      return h('div', { 'data-readkit-wordbook': '', style: styles.learningView },
        h('div', { style: styles.learningHeader },
          h('strong', null, t('wordbook.title')),
          statsText ? h('span', { style: styles.meta }, statsText) : null,
        ),
        h('div', { style: styles.learningActions },
          h('a', {
            'data-readkit-export-anki': '',
            href: learningUrl('export', { format: 'anki' }),
            download: 'readkit-anki.txt',
            style: styles.linkButton,
          }, t('wordbook.exportAnki')),
          h('a', {
            'data-readkit-export-csv': '',
            href: learningUrl('export', { format: 'csv' }),
            download: 'readkit-wordbook.csv',
            style: styles.linkButton,
          }, t('wordbook.exportCsv')),
        ),
        error
          ? h('div', { 'data-readkit-wordbook-error': '', role: 'alert', style: styles.error },
              error,
              h('button', {
                type: 'button',
                'data-readkit-wordbook-retry': '',
                onClick: () => setReloads(value => value + 1),
                style: { ...styles.navButton, marginLeft: 8 },
              }, t('wordbook.retry')))
          : null,
        deleteError
          ? h('div', { 'data-readkit-wordbook-error': '', role: 'alert', style: styles.error }, deleteError)
          : null,
        items === null && !error
          ? h('div', { style: styles.note }, t('wordbook.loading'))
          : null,
        items !== null && items.length === 0 && !error
          ? h('div', { 'data-readkit-wordbook-empty': '', style: styles.note }, t('wordbook.empty'))
          : null,
        items && items.length > 0
          ? items.map(item => {
              const itemId = String(item?.id ?? '')
              const busy = deleting === itemId
              return h('div', {
                key: itemId,
                'data-readkit-word-item': '',
                'data-word-id': itemId,
                style: styles.wordItem,
              },
                h('div', { style: styles.wordHead },
                  h('strong', { style: styles.wordEn }, String(item?.en ?? '')),
                  item?.phonetic ? h('span', { style: styles.meta }, String(item.phonetic)) : null,
                  item?.pos ? h('span', { style: styles.meta }, String(item.pos)) : null,
                ),
                h('div', { style: styles.wordZh }, String(item?.zh ?? '')),
                item?.example_en
                  ? h('div', { style: styles.wordExample },
                      String(item.example_en),
                      item.example_zh ? ` ${String(item.example_zh)}` : '')
                  : null,
                item?.sentence && !item?.example_en
                  ? h('div', { style: styles.wordExample }, String(item.sentence))
                  : null,
                h('div', null,
                  h('button', {
                    type: 'button',
                    'data-readkit-word-delete': '',
                    disabled: busy,
                    'aria-busy': busy ? true : undefined,
                    onClick: () => removeWord(item),
                    style: { ...styles.navButton, ...(busy ? styles.navButtonOff : {}) },
                  }, busy ? t('wordbook.deleting') : t('wordbook.delete'))),
              )
            })
          : null,
      )
    }

    /** 复习视图：只在打开时读取 /readkit/api/learning?action=review。 */
    function ReviewView({ t }) {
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
        content = h('div', { 'data-readkit-review-loading': '', style: styles.note }, t('review.loading'))
      } else if (!error) {
        if (!card) {
          const finishedRound = finished > 0
          content = h('div', { 'data-readkit-review-done': '', style: styles.reviewDone },
            h('div', null, finishedRound ? t('review.done') : t('review.empty')),
            finishedRound
              ? h('div', { style: styles.meta },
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
                      style: { color: 'var(--dsw-alias-state-business-primary, #2f6bff)', fontWeight: 600 },
                    }, part.text)
                  : h('span', { key: `text-${partIndex}` }, part.text)
              ))
            : t('review.promptNeutral')
          const displayExample = String(card.example_en || card.sentence || '')
          content = h('div', null,
            h('div', { 'data-readkit-review-progress': '', style: styles.reviewMeta },
              fill(t('review.progress'), { index: index + 1, total })),
            h('div', { 'data-readkit-review-front': '', style: styles.reviewFront }, front),
            revealed
              ? h('div', { 'data-readkit-review-back': '', style: styles.reviewBack },
                  h('strong', { 'data-readkit-review-word': '', style: styles.reviewWord }, String(card.en ?? '')),
                  card.phonetic
                    ? h('div', { 'data-readkit-review-phonetic': '', style: styles.meta }, String(card.phonetic))
                    : null,
                  h('div', { 'data-readkit-review-zh': '', style: styles.reviewZh }, String(card.zh ?? '')),
                  displayExample
                    ? h('div', { 'data-readkit-review-example': '', style: styles.reviewExample }, displayExample)
                    : null,
                  card.example_zh
                    ? h('div', { 'data-readkit-review-example-zh': '', style: styles.reviewExample }, String(card.example_zh))
                    : null,
                  card.mnemonic
                    ? h('div', { 'data-readkit-review-mnemonic': '', style: styles.reviewMnemonic }, String(card.mnemonic))
                    : null,
                  h('div', { style: styles.reviewActions },
                    h('button', {
                      type: 'button',
                      'data-readkit-review-speak': '',
                      onClick: () => { speakWord(card.en) },
                      style: styles.navButton,
                    }, t('review.speak')),
                  ),
                  h('div', { style: styles.gradeRow },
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
                        style: { ...styles.gradeButton, ...(busy ? styles.navButtonOff : {}) },
                      },
                        h('span', null, t(`review.grade.${value}`)),
                        preview ? h('span', { style: styles.gradePreview }, String(preview)) : null,
                      )
                    }),
                  ),
                )
              : h('div', { style: styles.reviewActions },
                  h('button', {
                    type: 'button',
                    'data-readkit-review-show': '',
                    onClick: () => setRevealed(true),
                    style: styles.studyGenerate,
                  }, t('review.show')),
                ),
            gradeError
              ? h('div', { 'data-readkit-review-error': '', role: 'alert', style: styles.error }, gradeError)
              : null,
          )
        }
      }

      return h('div', { 'data-readkit-review': '', style: styles.learningView },
        h('div', { style: styles.learningHeader },
          h('strong', null, t('review.title')),
          statsText ? h('span', { style: styles.meta }, statsText) : null,
        ),
        error
          ? h('div', { 'data-readkit-review-error': '', role: 'alert', style: styles.error },
              error,
              h('button', {
                type: 'button',
                'data-readkit-review-retry': '',
                onClick: () => setReloads(value => value + 1),
                style: { ...styles.navButton, marginLeft: 8 },
              }, t('review.retry')))
          : null,
        content,
      )
    }

    /** 书架：所有书 + 进度 + 添加书籍。 */
    function Shelf({ t, workspaceId, askAI }) {
      const [books, setBooks] = useState(null)
      const [failed, setFailed] = useState('')
      const [reloads, setReloads] = useState(0)
      const [importing, setImporting] = useState('')
      const [importError, setImportError] = useState('')
      const [added, setAdded] = useState(null)
      const [removing, setRemoving] = useState('')
      const [removeError, setRemoveError] = useState('')
      const [openId, setOpenId] = useState(null)
      const [library, setLibrary] = useState('')
      const [learningView, setLearningView] = useState(null)
      const [learningNonce, setLearningNonce] = useState(0)
      const fileInput = useRef(null)
      const openLearning = (view) => {
        setLearningView(view)
        // 再次点击同一入口也会重新挂载并刷新列表。
        setLearningNonce(value => value + 1)
      }

      useEffect(() => {
        let live = true
        report('render')
        fetch('/readkit/api/books')
          .then(response => response.json())
          .then(data => { if (live) { setBooks(data.books ?? []); setLibrary(data.library ?? ''); setFailed('') } })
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
          setOpenId(data.book?.id ?? null)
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
          setBooks(previous => Array.isArray(previous)
            ? previous.filter(item => item && item.id !== id)
            : previous)
          setOpenId(current => (current === id ? null : current))
          setAdded(current => (current && current.id === id ? null : current))
        } catch (error) {
          setRemoveError(String(error?.message ?? error) || t('book.removeFailed'))
        } finally {
          setRemoving('')
        }
      }

      const status = importing
        ? fill(t('import.progress'), { name: importing })
        : added
          ? fill(t('import.success'), { title: added.title ?? added.name, chapters: added.chapters ?? 0 })
          : ''

      return h('div', { style: styles.root },
        h('div', { style: styles.bar },
          h('strong', { style: { flex: '1 1 auto' } }, t('tab.title')),
          h('button', {
            type: 'button',
            'data-readkit-wordbook-open': '',
            onClick: () => openLearning('wordbook'),
            style: styles.add,
          }, t('learning.wordbook')),
          h('button', {
            type: 'button',
            'data-readkit-review-open': '',
            onClick: () => openLearning('review'),
            style: styles.add,
          }, t('learning.review')),
          learningView
            ? h('button', {
                type: 'button',
                'data-readkit-learning-close': '',
                title: t('learning.closeTitle'),
                onClick: () => setLearningView(null),
                style: styles.navButton,
              }, t('learning.close'))
            : null,
          h('button', {
            type: 'button',
            disabled: Boolean(importing),
            'aria-busy': Boolean(importing),
            title: t('import.formats'),
            onClick: () => fileInput.current?.click(),
            style: { ...styles.add, ...(importing ? styles.addBusy : {}) },
          }, importing ? t('import.busy') : t('import.button')),
          h('input', {
            ref: fileInput,
            type: 'file',
            accept: ACCEPT,
            style: { display: 'none' },
            onChange: (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) addBook(file)
            },
          }),
        ),
        status ? h('div', { style: styles.status, role: 'status' }, status) : null,
        added?.warnings?.length
          ? h('div', { style: styles.warning, role: 'alert' },
              added.warnings.map((warning, index) => h('div', { key: `${warning}-${index}` },
                t(WARNING_KEYS[warning] ?? 'import.warnOther'))))
          : null,
        importError ? h('div', { style: styles.error, role: 'alert' }, `${t('import.failed')}: ${importError}`) : null,
        removeError ? h('div', { 'data-readkit-remove-error': '', style: styles.error, role: 'alert' }, removeError) : null,
        h('div', { style: learningView ? { ...styles.body, display: 'none' } : styles.body },
          failed
            ? h('div', { style: styles.error }, `${t('error')}: ${failed}`)
            : books === null
              ? h('div', { style: styles.note }, t('shelf.loading'))
              : books.length === 0
                ? h('div', { style: styles.note }, t('shelf.empty'))
                : books.map(book => h(BookRow, {
                    key: book.id,
                    book,
                    t,
                    open: openId === book.id,
                    revision: reloads,
                    workspaceId,
                    library,
                    askAI,
                    onToggle: () => setOpenId(openId === book.id ? null : book.id),
                    removing: removing === book.id,
                    onRemove: () => removeBook(book),
                  })),
        ),
        learningView === 'wordbook'
          ? h('div', { style: styles.learningBody }, h(WordbookView, { key: `wordbook-${learningNonce}`, t }))
          : null,
        learningView === 'review'
          ? h('div', { style: styles.learningBody }, h(ReviewView, { key: `review-${learningNonce}`, t }))
          : null,
      )
    }

    /** 一本书：展开目录。 */
    function BookRow({ book, t, open, onToggle, revision, workspaceId, library, askAI, removing, onRemove }) {
      const percent = book.chapters ? Math.round((book.done / book.chapters) * 100) : 0

      return h('div', null,
        h('div', { style: styles.bookRow },
          h(Row, { onClick: onToggle, extraStyle: styles.bookRowMain },
            h('span', { style: styles.title }, `${open ? '▾' : '▸'} ${book.title}`),
            h('span', { style: styles.meta }, `${book.done}/${book.chapters} ${t('book.chapters')}`),
          ),
          h('button', {
            type: 'button',
            'data-readkit-remove-book': book.id,
            disabled: Boolean(removing),
            title: t('book.removeTitle'),
            onClick: onRemove,
            style: { ...styles.bookRemove, ...(removing ? styles.addBusy : {}) },
          }, removing ? t('book.removing') : t('book.remove')),
        ),
        h('div', { style: styles.progress },
          h('div', { style: { ...styles.progressFill, width: `${percent}%` } }),
        ),
        open ? h(BookChapters, {
          key: `${book.id}:${revision}`,
          id: book.id,
          t,
          workspaceId,
          library,
          askAI,
        }) : null,
      )
    }

    /** 目录：全书搜索、书签与章节列表，点开读原文；返回目录时定位到刚读的章节。 */
    function BookChapters({ id, t, workspaceId, library, askAI }) {
      const [book, setBook] = useState(null)
      const [chapter, setChapter] = useState(null)
      const [lastNo, setLastNo] = useState(null)
      const [target, setTarget] = useState(null)
      const [bookmarks, setBookmarks] = useState([])
      const [query, setQuery] = useState('')
      const [results, setResults] = useState(null)
      const [searchTotal, setSearchTotal] = useState(0)
      const [searchTruncated, setSearchTruncated] = useState(false)
      const [searching, setSearching] = useState(false)
      const [searchFailed, setSearchFailed] = useState(false)
      const [illustratedNos, setIllustratedNos] = useState(() => new Set())
      const listRef = useRef(null)
      const debounceRef = useRef(null)
      const searchToken = useRef(0)

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/book?id=${encodeURIComponent(id)}`)
          .then(response => response.json())
          .then(data => { if (live) setBook(data) })
          .catch(() => {})
        return () => { live = false }
      }, [id])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/bookmarks?id=${encodeURIComponent(id)}`)
          .then(response => response.json())
          .then(data => {
            if (live) setBookmarks(Array.isArray(data?.bookmarks) ? data.bookmarks : [])
          })
          .catch(() => {})
        return () => { live = false }
      }, [id])

      // 目录里标记已有插图本的章节；请求失败静默，不影响目录。
      useEffect(() => {
        if (chapter !== null) return
        let live = true
        fetch(`/readkit/api/illustrated?id=${encodeURIComponent(id)}`)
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
      }, [id, chapter])

      useEffect(() => {
        if (chapter !== null || lastNo === null) return
        const row = listRef.current?.querySelector(`[data-chapter="${lastNo}"]`)
        if (!row) return
        row.scrollIntoView({ block: 'center' })
        row.focus({ preventScroll: true })
      }, [chapter, lastNo, book])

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
        fetch(`/readkit/api/search?id=${encodeURIComponent(id)}&q=${encodeURIComponent(q)}`)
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
          .catch(error => {
            if (token !== searchToken.current) return
            console.error('[readkit] search failed', error)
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

      const openChapter = (nextNo, nextJump) => {
        const value = Number(nextNo)
        setTarget(nextJump
          ? { no: value, offset: Number(nextJump.offset) || 0, length: Number(nextJump.length) || 0 }
          : null)
        setLastNo(value)
        setChapter(value)
      }

      const upsertBookmark = (bookmark) => {
        if (!bookmark) return
        setBookmarks(list => {
          const next = list.filter(item => Number(item.no) !== Number(bookmark.no))
          next.push(bookmark)
          next.sort((a, b) => Number(a.no) - Number(b.no))
          return next
        })
      }

      const removeBookmark = (no) => {
        setBookmarks(list => list.filter(item => Number(item.no) !== Number(no)))
      }

      if (chapter !== null) {
        const toc = book?.toc ?? []
        const index = toc.findIndex(item => item.no === chapter)
        const current = index >= 0 ? toc[index] : undefined
        const prevChapter = index > 0 ? toc[index - 1] : null
        const nextChapter = index >= 0 && index < toc.length - 1 ? toc[index + 1] : null
        return h(Reader, {
          id,
          no: chapter,
          t,
          bookTitle: book?.title ?? id,
          chapterTitle: current?.title ?? '',
          chapterChars: current?.chars ?? 0,
          chapterPages: current?.pages ?? '',
          workspaceId,
          library,
          askAI,
          prevChapter,
          nextChapter,
          chapterPosition: index >= 0 ? `${index + 1} / ${toc.length}` : '',
          jump: target,
          bookmarked: bookmarks.some(item => Number(item.no) === chapter),
          onBookmarkAdded: upsertBookmark,
          onBookmarkRemoved: removeBookmark,
          onSwitch: (nextNo) => openChapter(nextNo, null),
          onBack: () => {
            setTarget(null)
            setChapter(null)
          },
        })
      }
      if (book === null) return h('div', { style: styles.note }, t('shelf.loading'))

      const trimmed = query.trim()
      const bookmarkNos = new Set(bookmarks.map(item => Number(item.no)))
      let searchNode = null
      if (trimmed) {
        if (searching) {
          searchNode = h('div', { style: styles.status }, t('search.searching'))
        } else if (searchFailed) {
          searchNode = h('div', { style: styles.error, role: 'alert' }, t('search.failed'))
        } else if (results !== null) {
          if (results.length === 0) {
            searchNode = h('div', { style: styles.status }, t('search.empty'))
          } else {
            searchNode = h('div', { style: styles.searchResults },
              h('div', { style: styles.status },
                fill(t('search.results'), { count: searchTotal })),
              searchTruncated
                ? h('div', { style: styles.status },
                    fill(t('search.truncated'), { shown: results.length, total: searchTotal }))
                : null,
              results.map((result, index) => h('button', {
                key: `${result.no}:${result.offset}:${index}`,
                type: 'button',
                'data-readkit-result': '',
                'data-chapter': result.no,
                onClick: () => openChapter(result.no, {
                  offset: result.offset,
                  length: result.length,
                }),
                style: styles.result,
              },
                h('div', { style: styles.resultHead },
                  h('span', { style: styles.resultTitle }, `${result.no} · ${result.title ?? ''}`),
                  h('span', { style: styles.meta },
                    fill(t('search.line'), { line: result.line ?? 0 })),
                ),
                h('div', { style: styles.resultContext },
                  String(result.before ?? ''),
                  h('mark', { style: styles.mark }, String(result.match ?? '')),
                  String(result.after ?? ''),
                ),
              )),
            )
          }
        }
      }

      return h('div', null,
        h('div', { style: styles.searchBox },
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
            style: styles.searchInput,
          }),
          h('button', {
            type: 'button',
            'data-readkit-search-submit': '',
            onClick: () => runSearch(query),
            style: styles.searchButton,
          }, t('search.button')),
          h('button', {
            type: 'button',
            'data-readkit-search-clear': '',
            onClick: () => {
              setQuery('')
              resetSearch()
            },
            style: styles.searchButton,
          }, t('search.clear')),
        ),
        searchNode,
        h('div', { 'data-readkit-bookmarks': '', style: styles.bookmarks },
          h('div', { style: styles.sectionTitle },
            h('span', null, t('bookmark.section')),
            h('span', { style: styles.meta }, String(bookmarks.length)),
          ),
          bookmarks.length === 0
            ? h('div', { style: styles.bookmarkEmpty }, t('bookmark.empty'))
            : bookmarks.map(bookmark => h('button', {
                key: `${bookmark.no}:${bookmark.offset ?? 0}`,
                type: 'button',
                'data-readkit-bookmark': '',
                'data-chapter': bookmark.no,
                onClick: () => openChapter(bookmark.no, {
                  offset: bookmark.offset,
                  length: 0,
                }),
                style: styles.bookmarkRow,
              },
                h('div', { style: styles.bookmarkHead },
                  h('span', { style: styles.title }, `${bookmark.no} · ${bookmark.title ?? ''}`),
                ),
                h('div', { style: styles.bookmarkExcerpt }, bookmark.excerpt ?? ''),
              )),
        ),
        h('div', { ref: listRef }, (book.toc ?? []).map(item => h(Row, {
          key: item.no,
          chapterNo: item.no,
          current: item.no === lastNo,
          onClick: () => openChapter(item.no, null),
          extraStyle: {
            paddingLeft: 22, paddingTop: 4, paddingBottom: 4,
            ...(item.no === lastNo
              ? {
                  background: 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.05))',
                  boxShadow: 'inset 2px 0 0 var(--dsw-alias-state-business-primary, #2f6bff)',
                }
              : {}),
          },
        },
          h('span', { style: styles.title },
            `${item.done ? '✅' : '⬜'} ${bookmarkNos.has(Number(item.no)) ? '★ ' : ''}${item.title}`),
          illustratedNos.has(Number(item.no))
            ? h('span', {
                'data-readkit-illustrated-mark': '',
                title: t('illustrated.mark'),
                'aria-label': t('illustrated.mark'),
                style: styles.illustratedMark,
              }, '🖼')
            : null,
          h('span', { style: styles.meta }, String(item.chars)),
          item.pages
            ? h('span', {
                'data-readkit-chapter-pages': '',
                style: styles.meta,
              }, fill(t('chapter.pages'), { pages: item.pages }))
            : null,
        ))),
      )
    }

    /** 阅读器：一章原文 / 译文三模式，可切上下章、加书签、搜索定位，并新开对话让 AI 帮读、翻译或做插图本。 */
    function Reader({
      id, no, t, onBack, bookTitle, chapterTitle, chapterChars, chapterPages,
      workspaceId, library, askAI, prevChapter, nextChapter, chapterPosition, onSwitch,
      jump, bookmarked, onBookmarkAdded, onBookmarkRemoved,
    }) {
      const [result, setResult] = useState(null)
      const [aiBusy, setAiBusy] = useState(null)
      const [askError, setAskError] = useState('')
      const [bookmarkBusy, setBookmarkBusy] = useState(false)
      const [bookmarkError, setBookmarkError] = useState('')
      const [mode, setMode] = useState('original')
      const [editions, setEditions] = useState([])
      const [editionsLoaded, setEditionsLoaded] = useState(false)
      const [viewing, setViewing] = useState(null)
      const [notice, setNotice] = useState(null)
      const [reloads, setReloads] = useState(0)
      // 学习层：查词弹层与学习阅读视图。全部由用户动作触发，不在挂载时请求。
      const [lookup, setLookup] = useState(null)
      const [studyOpen, setStudyOpen] = useState(false)
      const [studyMode, setStudyMode] = useState('annotate')
      const [studyDirection, setStudyDirection] = useState('zh-en')
      const [studyLevel, setStudyLevel] = useState('B1')
      const [studyRatio, setStudyRatio] = useState('12')
      const [studyConfig, setStudyConfig] = useState(null)
      const [studyConfigState, setStudyConfigState] = useState('idle')
      const [studyConfigError, setStudyConfigError] = useState('')
      const [studyGenerating, setStudyGenerating] = useState(false)
      const [studyResult, setStudyResult] = useState(null)
      const [studyError, setStudyError] = useState('')
      const aliveRef = useRef(true)
      const latestNo = useRef(no)
      const askToken = useRef(0)
      const lookupToken = useRef(0)
      const configToken = useRef(0)
      const studyToken = useRef(0)
      const selectionStamp = useRef({ word: '', at: 0 })
      const readerRef = useRef(null)
      const bodyRef = useRef(null)
      latestNo.current = no

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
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
      }, [id, no, reloads])

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/illustrated?id=${encodeURIComponent(id)}`)
          .then(response => {
            if (!response.ok) throw new Error(`readkit illustrated failed: ${response.status}`)
            return response.json()
          })
          .then(data => {
            if (!live) return
            setEditions(Array.isArray(data?.editions) ? data.editions : [])
          })
          .catch(() => { /* 插图本列表读取失败时静默，不影响原文阅读 */ })
          .finally(() => { if (live) setEditionsLoaded(true) })
        return () => { live = false }
      }, [id, reloads])

      useEffect(() => {
        askToken.current += 1
        setAiBusy(null)
        setAskError('')
        setBookmarkBusy(false)
        setBookmarkError('')
        setViewing(null)
        setNotice(null)
        // 切换章节时退出学习视图、关闭查词弹层并清空学习状态。
        lookupToken.current += 1
        configToken.current += 1
        studyToken.current += 1
        selectionStamp.current = { word: '', at: 0 }
        setLookup(null)
        setStudyOpen(false)
        setStudyConfig(null)
        setStudyConfigState('idle')
        setStudyConfigError('')
        setStudyGenerating(false)
        setStudyResult(null)
        setStudyError('')
        if (bodyRef.current) bodyRef.current.scrollTop = 0
        readerRef.current?.scrollIntoView({ block: 'start' })
      }, [no])

      const data = result && result.no === no ? result : null
      const text = typeof data?.text === 'string' ? data.text : ''
      const activeJump = jump && jump.no === no ? jump : null
      const translation = data && data.translation && typeof data.translation === 'object'
        ? data.translation
        : null
      const translationBlocks = translation && Array.isArray(translation.blocks)
        ? translation.blocks
        : null
      const hasTranslation = Boolean(translation && translationBlocks)
      const canParallel = hasTranslation && translation.aligned !== false
      const safeMode = mode === 'parallel'
        ? (canParallel ? 'parallel' : 'original')
        : mode === 'zh'
          ? (hasTranslation ? 'zh' : 'original')
          : 'original'
      const language = typeof data?.language === 'string' ? data.language : ''
      const sourceBlocks = Array.isArray(data?.blocks) ? data.blocks : (text ? [text] : [])
      const showTranslate = Boolean(data && !data.error && !hasTranslation && language !== 'zh')
      const translatedTitle = typeof translation?.title === 'string' ? translation.title.trim() : ''
      // 学习模式可用性：英文原章可标难词；中混英需中文原章或就绪译文，英混中需英文原章。
      const chapterReady = Boolean(data && !data.error)
      const canAnnotateStudy = chapterReady && language !== 'zh'
      const canMixedZhEn = chapterReady && (language === 'zh' || hasTranslation)
      const canMixedEnZh = chapterReady && language !== 'zh'
      const canMixedStudy = canMixedZhEn || canMixedEnZh
      const studyAvailable = canAnnotateStudy || canMixedStudy
      const studyLlmReady = studyConfigState === 'ready' && studyConfig?.llmAvailable === true
      const studyDirectionAvailable = (studyDirection === 'en-zh' && canMixedEnZh)
        || (studyDirection === 'zh-en' && canMixedZhEn)
      const studyModeUsable = (studyMode === 'annotate' && canAnnotateStudy)
        || (studyMode === 'mixed' && canMixedStudy && studyDirectionAvailable)
      const canGenerateStudy = studyLlmReady && !studyGenerating && studyModeUsable

      // 章节或译文变化后，当前混读方向不可用时回落到可用方向。
      useEffect(() => {
        if (studyDirection === 'zh-en' && !canMixedZhEn && canMixedEnZh) setStudyDirection('en-zh')
        else if (studyDirection === 'en-zh' && !canMixedEnZh && canMixedZhEn) setStudyDirection('zh-en')
      }, [studyDirection, canMixedZhEn, canMixedEnZh])

      // 章节数据到达后，把不可用的翻译模式回退到原文。
      useEffect(() => {
        if (!data) return
        if (mode !== safeMode) setMode(safeMode)
      }, [data, mode, safeMode])

      // 搜索/书签跳转仍按原文定位：有跳转时进入原文模式。
      useEffect(() => {
        if (activeJump) setMode('original')
      }, [no, activeJump])

      // 章节文字渲染完成后按跳转目标定位：命中高亮滚到正文中部；书签按比例恢复位置。
      useEffect(() => {
        if (!data || data.error) return
        if (safeMode !== 'original') return
        const body = bodyRef.current
        if (!body) return
        const scroller = findScrollContainer(body)
        if (activeJump && activeJump.length > 0) {
          const mark = body.querySelector('[data-readkit-hit]')
          if (!mark) return
          const view = scrollViewportOf(scroller)
          const markRect = mark.getBoundingClientRect()
          const delta = markRect.top - view.top
          scroller.scrollTop = Math.max(0,
            scroller.scrollTop + delta - Math.max(0, scroller.clientHeight - markRect.height) / 2)
          return
        }
        if (activeJump && activeJump.offset > 0 && text.length > 0) {
          const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
          const ratio = Math.max(0, Math.min(1, activeJump.offset / text.length))
          scroller.scrollTop = ratio * maxScroll
        }
      }, [no, data, activeJump, text, safeMode])

      const chapterEditions = editions.filter(item => (
        item && Number(item.chapterNo) === Number(no)
        && (item.status === undefined || item.status === 'ready')
        && typeof item.url === 'string' && item.url.length > 0
      ))
      const currentEdition = chapterEditions.reduce((best, item) => (
        !best || editionVersionOf(item) >= editionVersionOf(best) ? item : best
      ), null)

      function refresh() {
        setNotice(null)
        setAskError('')
        setBookmarkError('')
        setReloads(value => value + 1)
      }

      async function openAI(kind) {
        if (aiBusy) return
        setAskError('')
        if (!workspaceId || !library) {
          setAskError(t('ask.unavailable'))
          return
        }
        if (typeof askAI !== 'function') {
          setAskError(t('ask.failed'))
          return
        }
        const values = {
          book: bookTitle ?? id,
          no,
          title: chapterTitle || data?.title || '',
          dir: joinPath(library, id),
          chars: chapterChars ?? data?.chars ?? 0,
        }
        const promptKey = kind === 'translate'
          ? 'translate.prompt'
          : kind === 'illustrate'
            ? 'illustrate.prompt'
            : 'ask.prompt'
        const prompt = fill(t(promptKey), values)
        const token = ++askToken.current
        setAiBusy(kind)
        // 先显示“已在新对话中开始”的提示，失败时再撤掉，避免等待期间界面没有反馈。
        if (kind === 'translate' || kind === 'illustrate') setNotice(kind)
        try {
          await askAI({
            workspaceId,
            prompt,
            shouldOpen: () => aliveRef.current && latestNo.current === no && askToken.current === token,
          })
        } catch (error) {
          if (askToken.current !== token) return
          console.error('[readkit] ask AI failed', error)
          report('ask-failed', error?.message ?? error)
          setAskError(t('ask.failed'))
          setNotice(null)
        } finally {
          if (askToken.current === token) setAiBusy(null)
        }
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
            if (typeof onBookmarkRemoved === 'function') onBookmarkRemoved(chapterNo)
          } else {
            const body = bodyRef.current
            const scroller = body ? findScrollContainer(body) : null
            const maxScroll = scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0
            const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / maxScroll)) : 0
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
            if (typeof onBookmarkAdded === 'function') onBookmarkAdded(value.bookmark)
          }
        } catch (error) {
          console.error('[readkit] bookmark action failed', error)
          report('bookmark-failed', error?.message ?? error)
          if (latestNo.current === chapterNo) setBookmarkError(t('bookmark.failed'))
        } finally {
          if (latestNo.current === chapterNo) setBookmarkBusy(false)
        }
      }

      // ---------------------------------------------------------- 查词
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
          const data = await response.json().catch(() => null)
          if (!aliveRef.current || latestNo.current !== no || lookupToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, data, 'lookup.failed'))
          setLookup({
            status: 'ready',
            word,
            seq: token,
            sentence,
            gloss,
            entry: normalizeLookupEntry(data?.entry, word),
            saved: Boolean(data?.saved),
            saving: false,
            saveError: '',
          })
        } catch (error) {
          if (!aliveRef.current || latestNo.current !== no || lookupToken.current !== token) return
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
            bookTitle: bookTitle ?? id,
            chapterNo: no,
            chapterTitle: chapterTitle || data?.title || '',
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
        if (safeMode !== 'original' || studyOpen || viewing) return
        const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
          ? window.getSelection()
          : null
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
        const pre = event.currentTarget
        if (!pre || !pre.contains(selection.anchorNode) || !pre.contains(selection.focusNode)) return
        const word = cleanWordSelection(selection.toString())
        if (!word) return
        const now = Date.now()
        const stamp = selectionStamp.current
        // 双击的第二次 mouseup 会先触发查词，紧随其后的 dblclick 不再重复请求；
        // 用户主动再次双击同一个词（没有新的 mouseup 时）仍然会查词。
        if (stamp.word === word && source === 'dblclick' && stamp.source === 'mouseup' && now - stamp.at < 500) return
        if (stamp.word === word && source === 'mouseup' && stamp.source === 'mouseup' && now - stamp.at < 200) return
        selectionStamp.current = { word, at: now, source }
        triggerLookup(word, { sentence: sentenceForSelection(selection, pre) })
      }

      // ---------------------------------------------------------- 学习视图
      function applyConfig(data) {
        const llm = data && data.llm && typeof data.llm === 'object' ? data.llm : {}
        const tts = data && data.tts && typeof data.tts === 'object' ? data.tts : {}
        return {
          llmAvailable: llm.available === true,
          ttsAvailable: tts.available === true,
          levels: Array.isArray(data?.levels) ? data.levels : null,
          defaultLevel: typeof data?.defaultLevel === 'string' ? data.defaultLevel : null,
          ratioRange: data && data.ratioRange && typeof data.ratioRange === 'object' ? data.ratioRange : null,
        }
      }

      async function fetchStudyConfig() {
        const token = ++configToken.current
        const chapterNo = no
        setStudyConfigState('loading')
        setStudyConfigError('')
        try {
          const response = await fetch(learningUrl('config'))
          const data = await response.json().catch(() => null)
          if (!aliveRef.current || latestNo.current !== chapterNo || configToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, data, 'study.configError'))
          setStudyConfig(applyConfig(data))
          setStudyConfigState('ready')
        } catch (error) {
          if (!aliveRef.current || latestNo.current !== chapterNo || configToken.current !== token) return
          setStudyConfig(null)
          setStudyConfigState('error')
          setStudyConfigError(readableError(t, error, 'study.configError'))
        }
      }

      function openStudy() {
        if (!studyAvailable) return
        setStudyOpen(true)
        setStudyMode(canAnnotateStudy ? 'annotate' : 'mixed')
        setStudyDirection(canMixedZhEn ? 'zh-en' : 'en-zh')
        setStudyError('')
        setStudyConfig(null)
        fetchStudyConfig()
      }

      function closeStudy() {
        studyToken.current += 1
        configToken.current += 1
        setStudyOpen(false)
        setStudyGenerating(false)
        setStudyError('')
        setStudyConfig(null)
        setStudyConfigState('idle')
        setStudyConfigError('')
      }

      async function generateStudy() {
        if (studyGenerating || !canGenerateStudy) return
        const modeValue = studyMode === 'mixed' ? 'mixed' : 'annotate'
        if (modeValue === 'annotate' && !canAnnotateStudy) return
        if (modeValue === 'mixed' && (!canMixedStudy || !studyDirectionAvailable)) return
        const level = STUDY_LEVELS.includes(studyLevel) ? studyLevel : 'B1'
        let ratio = null
        if (modeValue === 'mixed') {
          const parsed = Math.round(Number(studyRatio))
          ratio = Number.isFinite(parsed) ? Math.min(30, Math.max(5, parsed)) : 12
        }
        const payload = { id, no, mode: modeValue, level, ratio }
        if (modeValue === 'mixed') payload.direction = studyDirection
        const token = ++studyToken.current
        const chapterNo = no
        setStudyGenerating(true)
        setStudyError('')
        try {
          const response = await fetch(learningUrl('generate'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const data = await response.json().catch(() => null)
          if (!aliveRef.current || latestNo.current !== chapterNo || studyToken.current !== token) return
          if (!response.ok) throw new Error(learningErrorText(t, data, 'study.generateFailed'))
          const result = data && data.result && typeof data.result === 'object' ? data.result : null
          if (!result || !Array.isArray(result.blocks)) throw new Error(t('study.invalidResult'))
          setStudyResult(result)
        } catch (error) {
          if (!aliveRef.current || latestNo.current !== chapterNo || studyToken.current !== token) return
          setStudyError(readableError(t, error, 'study.generateFailed'))
        } finally {
          if (aliveRef.current && latestNo.current === chapterNo && studyToken.current === token) {
            setStudyGenerating(false)
          }
        }
      }

      const title = data?.title ?? chapterTitle ?? ''
      const highlight = activeJump && activeJump.length > 0 && text.length > 0
        ? (() => {
            const start = Math.max(0, Math.min(text.length, Math.round(Number(activeJump.offset) || 0)))
            const end = Math.min(text.length, start + Math.max(0, Math.round(Number(activeJump.length) || 0)))
            return start < end ? { start, end } : null
          })()
        : null
      const preChildren = highlight
        ? [
            text.slice(0, highlight.start),
            h('mark', {
              key: 'hit',
              'data-readkit-hit': '',
              style: styles.hit,
            }, text.slice(highlight.start, highlight.end)),
            text.slice(highlight.end),
          ]
        : [text]

      const modeButtons = hasTranslation
        ? h('div', { 'data-readkit-modes': '', role: 'group', style: styles.modeGroup },
            [
              ['original', 'mode.original'],
              ...(canParallel ? [['parallel', 'mode.parallel']] : []),
              ['zh', 'mode.zh'],
            ].map(([value, key]) => h('button', {
              key: value,
              type: 'button',
              'data-readkit-mode': value,
              'aria-pressed': safeMode === value ? 'true' : 'false',
              onClick: () => setMode(value),
              style: { ...styles.modeButton, ...(safeMode === value ? styles.modeButtonActive : {}) },
            }, t(key))))
        : null

      const translateButton = showTranslate
        ? h('button', {
            type: 'button',
            'data-readkit-translate': '',
            disabled: Boolean(aiBusy),
            'aria-busy': aiBusy === 'translate' ? true : undefined,
            title: t('translate.title'),
            onClick: () => openAI('translate'),
            style: { ...styles.actionButton, ...(aiBusy ? styles.navButtonOff : {}) },
          }, aiBusy === 'translate' ? t('translate.busy') : t('translate.button'))
        : null

      const illustrationButton = data && !data.error
        ? (currentEdition
            ? h('button', {
                type: 'button',
                'data-readkit-open-illustration': '',
                title: t('illustration.openTitle'),
                onClick: () => setViewing(currentEdition),
                style: styles.actionButton,
              }, t('illustration.open'))
            : h('button', {
                type: 'button',
                'data-readkit-generate-illustration': '',
                // 列表还没读到时先占位（禁用）；有 ready 版本会随即换成“看插图本”。
                disabled: Boolean(aiBusy) || !editionsLoaded,
                'aria-busy': aiBusy === 'illustrate' ? true : undefined,
                title: t('illustration.generateTitle'),
                onClick: () => {
                  if (editionsLoaded) openAI('illustrate')
                },
                style: { ...styles.actionButton, ...(aiBusy || !editionsLoaded ? styles.navButtonOff : {}) },
              }, aiBusy === 'illustrate' ? t('illustration.busy') : t('illustration.generate')))
        : null

      const studyButton = studyAvailable
        ? h('button', {
            type: 'button',
            'data-readkit-study-open': '',
            title: t('learning.studyTitle'),
            onClick: openStudy,
            style: styles.actionButton,
          }, t('learning.study'))
        : null

      const actionRow = !viewing && !studyOpen && (modeButtons || translateButton || illustrationButton || studyButton)
        ? h('div', { style: styles.actionRow }, modeButtons, translateButton, illustrationButton, studyButton)
        : null

      const alignWarning = hasTranslation && translation.aligned === false
        ? h('div', { 'data-readkit-align-warning': '', style: styles.warning }, t('warning.aligned'))
        : null
      const staleWarning = hasTranslation && translation.stale === true
        ? h('div', { 'data-readkit-stale-warning': '', style: styles.warning }, t('warning.stale'))
        : null
      const noticeNode = notice && data && !data.error && !viewing
        ? h('div', { 'data-readkit-generation-notice': '', role: 'status', style: styles.notice },
            t(notice === 'translate' ? 'translate.notice' : 'illustration.notice'))
        : null

      const readingContent = safeMode === 'parallel' && canParallel
        ? h('div', { 'data-readkit-parallel': '' },
            Array.from({ length: Math.max(sourceBlocks.length, translationBlocks.length) }, (_, index) => h('div', {
              key: index,
              'data-readkit-pair': '',
              style: styles.pair,
            },
              h('div', { 'data-readkit-src': '', style: styles.pairCol }, String(sourceBlocks[index] ?? '')),
              h('div', { 'data-readkit-zh': '', style: styles.pairCol }, String(translationBlocks[index] ?? '')),
            )))
        : safeMode === 'zh' && hasTranslation
          ? h('div', { 'data-readkit-zh-only': '' },
              translatedTitle
                ? h('div', { 'data-readkit-zh-title': '', style: styles.zhTitle }, translatedTitle)
                : null,
              translationBlocks.map((block, index) => h('div', {
                key: index,
                'data-readkit-zh': '',
                style: styles.block,
              }, String(block ?? ''))))
          : h('pre', {
              'data-readkit-original-text': '',
              style: styles.text,
              onDoubleClick: event => handleTextSelection(event, 'dblclick'),
              onMouseUp: event => handleTextSelection(event, 'mouseup'),
            }, ...preChildren)

      const endNav = data && !data.error
        ? h('div', { 'data-readkit-end-nav': '', style: styles.endNav },
            h('div', { style: styles.endLabel }, t('reader.end')),
            h('div', { style: styles.endButtons },
              h('button', {
                type: 'button',
                'data-readkit-end-prev': '',
                'aria-disabled': prevChapter ? undefined : true,
                title: prevChapter?.title ?? '',
                onClick: () => {
                  if (prevChapter) onSwitch(prevChapter.no)
                },
                style: { ...styles.navButton, ...(prevChapter ? {} : styles.navButtonOff) },
              }, t('reader.prev')),
              h('button', {
                type: 'button',
                'data-readkit-end-next': '',
                'aria-disabled': nextChapter ? undefined : true,
                title: nextChapter?.title ?? '',
                onClick: () => {
                  if (nextChapter) onSwitch(nextChapter.no)
                },
                style: { ...styles.navButton, ...(nextChapter ? {} : styles.navButtonOff) },
              }, t('reader.next')),
            ),
            chapterPosition
              ? h('div', { style: styles.endPosition }, chapterPosition)
              : null,
          )
        : null

      // 查词弹层：所有字段都按纯文本渲染，不把模型文本当 HTML。
      const lookupNode = lookup
        ? h('div', {
            'data-readkit-lookup': '',
            role: 'dialog',
            'aria-label': t('lookup.title'),
            style: styles.lookup,
          },
            h('div', { style: styles.lookupHead },
              h('strong', { 'data-readkit-lookup-word': '', style: styles.lookupWord },
                lookup.entry?.word || lookup.word || ''),
              h('button', {
                type: 'button',
                'data-readkit-lookup-close': '',
                title: t('lookup.close'),
                'aria-label': t('lookup.close'),
                onClick: closeLookup,
                style: styles.lookupClose,
              }, '×'),
            ),
            lookup.status === 'ready'
              ? h('div', null,
                  h('div', { style: styles.lookupRow },
                    h('span', { 'data-readkit-lookup-phonetic': '', style: styles.lookupPhonetic },
                      lookup.entry?.phonetic ?? ''),
                    h('span', { 'data-readkit-lookup-pos': '', style: styles.lookupPos },
                      lookup.entry?.pos ?? ''),
                  ),
                  h('div', { 'data-readkit-lookup-meaning': '', style: styles.lookupMeaning },
                    lookup.entry?.meaning_zh ?? ''),
                  h('div', { style: styles.lookupLabel }, t('lookup.example')),
                  h('div', { 'data-readkit-lookup-example': '', style: styles.lookupExample },
                    lookup.entry?.example_en ?? ''),
                  h('div', { 'data-readkit-lookup-example-zh': '', style: styles.lookupExampleZh },
                    lookup.entry?.example_zh ?? ''),
                  lookup.entry?.mnemonic
                    ? h('div', { style: styles.lookupLabel }, t('lookup.mnemonic'))
                    : null,
                  lookup.entry?.mnemonic
                    ? h('div', { 'data-readkit-lookup-mnemonic': '', style: styles.lookupMnemonic },
                        lookup.entry.mnemonic)
                    : null,
                  lookup.saveError
                    ? h('div', { 'data-readkit-lookup-error': '', role: 'alert', style: styles.error },
                        lookup.saveError)
                    : null,
                  h('div', { style: styles.lookupActions },
                    h('button', {
                      type: 'button',
                      'data-readkit-lookup-speak': '',
                      onClick: () => { speakWord(lookup.entry?.word || lookup.word) },
                      style: styles.navButton,
                    }, t('lookup.speak')),
                    h('button', {
                      type: 'button',
                      'data-readkit-lookup-save': '',
                      disabled: Boolean(lookup.saved) || Boolean(lookup.saving),
                      'aria-busy': lookup.saving ? true : undefined,
                      onClick: saveLookup,
                      style: {
                        ...styles.actionButton,
                        ...((lookup.saved || lookup.saving) ? styles.navButtonOff : {}),
                      },
                    }, lookup.saved
                      ? t('lookup.saved')
                      : lookup.saving
                        ? t('lookup.saving')
                        : t('lookup.save')),
                  ),
                )
              : null,
            lookup.status === 'loading'
              ? h('div', { 'data-readkit-lookup-loading': '', role: 'status', style: styles.lookupLoading },
                  t('lookup.loading'))
              : null,
            lookup.status === 'error'
              ? h('div', { 'data-readkit-lookup-error': '', role: 'alert', style: styles.error },
                  lookup.error || t('lookup.failed'))
              : null,
          )
        : null

      // 学习阅读视图：body 中是结果 blocks 对应的 <p>，每个标记都是可点击查词的按钮。
      const studyNode = studyOpen
        ? (() => {
            const resultStats = studyResult?.stats && typeof studyResult.stats === 'object'
              ? studyResult.stats
              : null
            const resultMode = studyResult?.mode === 'mixed' ? 'mixed' : 'annotate'
            const resultDirection = resultMode === 'mixed' && studyResult?.direction === 'en-zh'
              ? 'en-zh'
              : 'zh-en'
            let statsText = ''
            if (studyResult) {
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
            const studyErrorText = studyConfigState === 'error'
              ? studyConfigError
              : (studyError || '')
            const studyModeButtons = []
            if (canAnnotateStudy) {
              studyModeButtons.push(h('button', {
                key: 'annotate',
                type: 'button',
                'data-readkit-study-mode': 'annotate',
                'aria-pressed': studyMode === 'annotate' ? 'true' : 'false',
                onClick: () => setStudyMode('annotate'),
                style: {
                  ...styles.modeButton,
                  ...(studyMode === 'annotate' ? styles.modeButtonActive : {}),
                },
              }, t('study.mode.annotate')))
            }
            if (canMixedStudy) {
              studyModeButtons.push(h('button', {
                key: 'mixed',
                type: 'button',
                'data-readkit-study-mode': 'mixed',
                'aria-pressed': studyMode === 'mixed' ? 'true' : 'false',
                onClick: () => setStudyMode('mixed'),
                style: {
                  ...styles.modeButton,
                  ...(studyMode === 'mixed' ? styles.modeButtonActive : {}),
                },
              }, t('study.mode.mixed')))
            }
            const studyDirectionButtons = []
            if (studyMode === 'mixed') {
              if (canMixedZhEn) {
                studyDirectionButtons.push(h('button', {
                  key: 'zh-en',
                  type: 'button',
                  'data-readkit-study-direction': 'zh-en',
                  'aria-pressed': studyDirection === 'zh-en' ? 'true' : 'false',
                  title: t('study.direction.zhEnTitle'),
                  onClick: () => setStudyDirection('zh-en'),
                  style: {
                    ...styles.modeButton,
                    ...(studyDirection === 'zh-en' ? styles.modeButtonActive : {}),
                  },
                }, t('study.direction.zhEn')))
              }
              if (canMixedEnZh) {
                studyDirectionButtons.push(h('button', {
                  key: 'en-zh',
                  type: 'button',
                  'data-readkit-study-direction': 'en-zh',
                  'aria-pressed': studyDirection === 'en-zh' ? 'true' : 'false',
                  title: t('study.direction.enZhTitle'),
                  onClick: () => setStudyDirection('en-zh'),
                  style: {
                    ...styles.modeButton,
                    ...(studyDirection === 'en-zh' ? styles.modeButtonActive : {}),
                  },
                }, t('study.direction.enZh')))
              }
            }
            const studyDirectionGroup = studyMode === 'mixed' && studyDirectionButtons.length > 0
              ? h('div', {
                  role: 'group',
                  'aria-label': t('study.directionLabel'),
                  'data-readkit-study-directions': '',
                  style: styles.modeGroup,
                }, studyDirectionButtons)
              : null
            return h('div', { 'data-readkit-study': '', style: styles.studyView },
              h('div', { style: styles.studyBar },
                h('button', {
                  type: 'button',
                  'data-readkit-study-close': '',
                  onClick: closeStudy,
                  style: styles.navButton,
                }, t('study.close')),
                h('strong', { style: styles.studyTitle }, t('study.title')),
                studyResult?.title
                  ? h('span', { style: styles.meta }, String(studyResult.title))
                  : null,
              ),
              h('div', { style: styles.studyControls },
                h('div', { role: 'group', 'aria-label': t('study.modeLabel'), style: styles.modeGroup },
                  studyModeButtons),
                studyDirectionGroup,
                h('label', { style: styles.studyField },
                  h('span', { style: styles.meta }, t('study.level')),
                  h('select', {
                    'data-readkit-study-level': '',
                    'aria-label': t('study.level'),
                    value: studyLevel,
                    onChange: event => setStudyLevel(event.target.value),
                    style: styles.select,
                  }, STUDY_LEVELS.map(level => h('option', { key: level, value: level },
                    t(`study.level.${level}`))))),
                h('label', { style: styles.studyField },
                  h('span', { style: styles.meta }, t('study.ratio')),
                  h('input', {
                    'data-readkit-study-ratio': '',
                    type: 'number',
                    min: 5,
                    max: 30,
                    step: 1,
                    value: studyRatio,
                    disabled: studyMode !== 'mixed',
                    'aria-label': t('study.ratio'),
                    title: t('study.ratioHint'),
                    onChange: event => setStudyRatio(event.target.value),
                    style: {
                      ...styles.numberInput,
                      ...(studyMode !== 'mixed' ? styles.inputOff : {}),
                    },
                  })),
                h('button', {
                  type: 'button',
                  'data-readkit-study-generate': '',
                  disabled: !canGenerateStudy,
                  'aria-busy': studyGenerating ? true : undefined,
                  onClick: generateStudy,
                  style: {
                    ...styles.studyGenerate,
                    ...(!canGenerateStudy ? styles.navButtonOff : {}),
                  },
                }, studyGenerating ? t('study.generating') : t('study.generate')),
              ),
              studyConfigState === 'loading'
                ? h('div', { 'data-readkit-study-progress': '', role: 'status', style: styles.status },
                    t('study.configLoading'))
                : null,
              studyConfigState === 'ready' && studyConfig && !studyConfig.llmAvailable
                ? h('div', { 'data-readkit-study-unavailable': '', role: 'status', style: styles.warning },
                    t('study.unavailable'))
                : null,
              studyGenerating
                ? h('div', { 'data-readkit-study-progress': '', role: 'status', style: styles.status },
                    t('study.generating'))
                : null,
              studyErrorText
                ? h('div', { 'data-readkit-study-error': '', role: 'alert', style: styles.error },
                    studyErrorText)
                : null,
              studyResult && resultStats && Number(resultStats.fallbackBlocks) > 0
                ? h('div', { 'data-readkit-study-warning': '', role: 'status', style: styles.warning },
                    fill(t('study.warningFallback'), { count: Number(resultStats.fallbackBlocks) }))
                : null,
              studyResult
                ? h('div', { 'data-readkit-study-stats': '', style: styles.status }, statsText)
                : null,
              !studyResult && !studyGenerating
                ? h('div', { 'data-readkit-study-empty': '', style: styles.note }, t('study.empty'))
                : null,
              studyResult
                ? h('div', { 'data-readkit-study-body': '', style: styles.studyBody },
                    (Array.isArray(studyResult.blocks) ? studyResult.blocks : []).map((block, blockIndex) => {
                      const tokens = parseMarkedText(block)
                      const plainBlock = plainTextOfTokens(tokens)
                      return h('p', { key: blockIndex, style: styles.studyBlock },
                        tokens.map((token, tokenIndex) => (
                          token.type === 'mark'
                            ? h('button', {
                                key: tokenIndex,
                                type: 'button',
                                'data-readkit-study-mark': '',
                                'data-word': token.visible,
                                'data-hint': token.hint,
                                title: token.hint,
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
                                style: styles.studyMark,
                              }, token.visible)
                            : h('span', { key: tokenIndex }, token.text)
                        )))
                    }))
                : null,
            )
          })()
        : null

      return h('div', { style: styles.root, ref: readerRef },
        h('div', {
          style: {
            ...styles.bar, borderBottom: 'none', paddingBottom: 4,
            position: 'sticky', top: 0, zIndex: 2,
            background: 'var(--dsw-alias-bg-base, #fff)',
          },
        },
          h(Row, { onClick: onBack, extraStyle: styles.back }, h('span', null, t('reader.back'))),
          h('span', {
            title,
            style: { ...styles.title, color: 'var(--dsw-alias-label-secondary, #555)' },
          }, title),
          chapterPages
            ? h('span', {
                'data-readkit-chapter-pages': '',
                style: styles.meta,
              }, fill(t('chapter.pages'), { pages: chapterPages }))
            : null,
          safeMode === 'original' && !viewing && !studyOpen
            ? h('button', {
                type: 'button',
                'data-readkit-bookmark-toggle': '',
                'aria-pressed': bookmarked ? 'true' : 'false',
                'aria-busy': bookmarkBusy ? true : undefined,
                title: bookmarked ? t('bookmark.removeTitle') : t('bookmark.addTitle'),
                onClick: toggleBookmark,
                style: { ...styles.navButton, ...(bookmarkBusy ? styles.navButtonOff : {}) },
              }, bookmarked ? t('bookmark.remove') : t('bookmark.add'))
            : null,
          h('button', {
            type: 'button',
            disabled: Boolean(aiBusy),
            'aria-busy': aiBusy === 'ask' ? true : undefined,
            title: t('ask.title'),
            onClick: () => openAI('ask'),
            style: { ...styles.ask, ...(aiBusy ? styles.askBusy : {}) },
          }, aiBusy === 'ask' ? t('ask.busy') : t('ask.button')),
          h('button', {
            type: 'button',
            'data-readkit-refresh': '',
            title: t('refresh.title'),
            onClick: refresh,
            style: styles.navButton,
          }, t('refresh.button')),
        ),
        actionRow,
        alignWarning,
        staleWarning,
        noticeNode,
        viewing ? null : h('div', { style: styles.navRow },
          h('button', {
            type: 'button',
            'data-readkit-prev': '',
            'aria-disabled': prevChapter ? undefined : true,
            title: prevChapter?.title ?? '',
            onClick: () => {
              if (prevChapter) onSwitch(prevChapter.no)
            },
            style: { ...styles.navButton, ...(prevChapter ? {} : styles.navButtonOff) },
          }, t('reader.prev')),
          h('span', { style: styles.navPosition }, chapterPosition ?? ''),
          h('button', {
            type: 'button',
            'data-readkit-next': '',
            'aria-disabled': nextChapter ? undefined : true,
            title: nextChapter?.title ?? '',
            onClick: () => {
              if (nextChapter) onSwitch(nextChapter.no)
            },
            style: { ...styles.navButton, ...(nextChapter ? {} : styles.navButtonOff) },
          }, t('reader.next')),
        ),
        askError ? h('div', { style: styles.error, role: 'alert' }, askError) : null,
        bookmarkError ? h('div', { style: styles.error, role: 'alert' }, bookmarkError) : null,
        h('div', { style: viewing ? styles.viewer : styles.body, ref: bodyRef },
          viewing
            ? h('div', { style: styles.viewerBar },
                h('button', {
                  type: 'button',
                  'data-readkit-illustration-back': '',
                  onClick: () => setViewing(null),
                  style: styles.navButton,
                }, t('illustration.back')),
                h('span', {
                  title: viewing.title ?? '',
                  style: styles.viewerTitle,
                }, viewing.title ?? t('illustration.frameTitle')),
                h('a', {
                  'data-readkit-illustration-newtab': '',
                  href: viewing.url,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  style: styles.newTabLink,
                }, t('illustration.newtab')),
              )
            : null,
          viewing
            ? h('iframe', {
                'data-readkit-illustration-frame': '',
                src: viewing.url,
                sandbox: '',
                title: viewing.title || t('illustration.frameTitle'),
                referrerPolicy: 'no-referrer',
                style: styles.frame,
              })
            : data === null
              ? h('div', { style: styles.note }, t('reader.loading'))
              : data.error
                ? h('div', { style: styles.error }, `${t('error')}: ${data.error}`)
                : studyOpen
                  ? studyNode
                  : h('div', null, readingContent, endNav),
        ),
        lookupNode,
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
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        report('module')
        // 解释语言跟随当前 UI locale：每次请求时通过宿主 locale 服务读取，不缓存初始值。
        readActiveLocale = () => ctx?.locale?.getLocale?.()?.active

        // 一键问 AI：在当前工作区新建对话，把“帮读这一章”的提示发给它，再切过去。
        const askAI = async ({ workspaceId, prompt, shouldOpen }) => {
          if (!workspaceId) throw new Error('readkit: workspace unavailable')
          if (!prompt) throw new Error('readkit: empty prompt')
          const sessionId = await ctx.sessions.create({ workspaceId })
          await ctx.sessions.using(sessionId, { source: 'controllerOperation' }, async (reference) => {
            await reference.ready
            const scope = ctx.sessions.scope(sessionId)
            const conversation = scope?.get('conversation')
            if (typeof conversation?.send !== 'function') {
              throw new Error('readkit: conversation service unavailable')
            }
            await conversation.send(prompt)
            if (typeof shouldOpen === 'function' && !shouldOpen()) return sessionId
            ctx.uiWorkspace.openSession(sessionId)
          })
          return sessionId
        }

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
          }, function ReadkitLibrary(slot) {
            const workspaceId = slot.useWorkspaces(
              snapshot => snapshot.items.find(item => item.sessionIds.includes(slot.sessionId))?.workspaceId,
            )
            return h(Shelf, { t, workspaceId, askAI })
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
            }, '📖', h('span', null, t('tab.title')))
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
