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
    }
    const WARNING_KEYS = {
      SCANNED_PDF: 'import.warnScanned',
      LOW_TEXT: 'import.warnLowText',
    }
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) => (
      values[key] === undefined ? match : String(values[key])
    ))
    const joinPath = (base, name) => {
      const root = String(base ?? '').replace(/[\\/]+$/, '')
      const sep = root.includes('\\') ? '\\' : '/'
      return `${root}${sep}${name}`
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
        'tab.description': '书架、章节进度与原文阅读，可直接添加本地书籍',
        'shelf.empty': '书库是空的。点右上角“添加书籍”导入一本。',
        'shelf.loading': '读取书库…',
        'book.chapters': '章',
        'reader.back': '← 目录',
        'reader.loading': '读取原文…',
        'reader.prev': '上一章',
        'reader.next': '下一章',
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
        'import.warnScanned': '疑似扫描版：几乎没有可提取的文字，当前只导入了极少量内容。扫描页需要先转写为文字再导入。',
        'import.warnLowText': '提取到的文字很少，可能是加密、图片版或提取失败。',
        'import.warnOther': '导入时出现提示，请检查书籍内容。',
        'ask.button': '问问 AI',
        'ask.busy': '打开中…',
        'ask.title': '新开一个对话，让 AI 帮读这一章',
        'ask.failed': '打开 AI 对话失败，请稍后重试。',
        'ask.unavailable': '暂时无法确定当前工作区或书库路径，请刷新页面后重试。',
        'ask.prompt': '请帮我读《{book}》的这一章（readkit 章节号 {no}，标题「{title}」）。\n书目录：{dir}\n请用 readkit 工具读取这一章原文（本章约 {chars} 字，内容长时可把 show 的 head 设得足够大或分段读），然后用通俗的话带我读：\n1. 用几句话概括这一章讲了什么；\n2. 梳理本章的核心内容、关键信息与逻辑关系（如果是故事，也说明人物与情节）；\n3. 指出值得注意的细节、伏笔、术语、难点或值得追问的地方。\n只依据原文，不确定的地方请直接说明。最后用一两句话告诉我这一章最值得记住的点。',
        'error': '读取失败',
      },
      en: {
        'tab.title': 'Reading library',
        'tab.description': 'Bookshelf, chapter progress and original text; add local books here',
        'shelf.empty': 'The library is empty. Use Add book above to import one.',
        'shelf.loading': 'Loading library…',
        'book.chapters': 'chapters',
        'reader.back': '← Contents',
        'reader.loading': 'Loading text…',
        'reader.prev': 'Previous',
        'reader.next': 'Next',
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
        'import.warnScanned': 'Likely a scanned PDF: almost no text could be extracted, so only a minimal amount was imported. Scanned pages need to be transcribed to text before importing.',
        'import.warnLowText': 'Very little text was extracted. The file may be encrypted, image-based, or failed to extract.',
        'import.warnOther': 'The import returned a notice; check the book content.',
        'ask.button': 'Ask AI',
        'ask.busy': 'Opening…',
        'ask.title': 'Open a new conversation and ask AI to help read this chapter',
        'ask.failed': 'Could not open the AI conversation. Try again.',
        'ask.unavailable': 'The current workspace or library path is unavailable. Refresh the page and try again.',
        'ask.prompt': 'Help me read this chapter of “{book}” (readkit chapter {no}, titled “{title}”).\nBook directory: {dir}\nUse the readkit tool to read the chapter text (about {chars} characters; if it is long, set show’s head large enough or read it in parts), then walk me through it in plain language:\n1. Summarize what this chapter is about in a few sentences.\n2. Lay out the chapter’s core content, key information, and logic (for a story, cover the characters and plot as well).\n3. Point out notable details, foreshadowing, terms, difficult spots, or useful questions to explore.\nBase your answer only on the text, and state clearly when something is uncertain. Finish with one or two sentences on the one thing worth remembering from this chapter.',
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
        borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))', flex: '0 0 auto',
      },
      body: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 16 },
      row: {
        display: 'flex', alignItems: 'baseline', gap: 8, width: '100%',
        padding: '7px 10px', border: 'none', borderRadius: 6, background: 'none',
        color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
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

    /** 书架：所有书 + 进度 + 添加书籍。 */
    function Shelf({ t, workspaceId, askAI }) {
      const [books, setBooks] = useState(null)
      const [failed, setFailed] = useState('')
      const [reloads, setReloads] = useState(0)
      const [importing, setImporting] = useState('')
      const [importError, setImportError] = useState('')
      const [added, setAdded] = useState(null)
      const [openId, setOpenId] = useState(null)
      const [library, setLibrary] = useState('')
      const fileInput = useRef(null)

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
        h('div', { style: styles.body },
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
                  })),
        ),
      )
    }

    /** 一本书：展开目录。 */
    function BookRow({ book, t, open, onToggle, revision, workspaceId, library, askAI }) {
      const percent = book.chapters ? Math.round((book.done / book.chapters) * 100) : 0

      return h('div', null,
        h(Row, { onClick: onToggle },
          h('span', { style: styles.title }, `${open ? '▾' : '▸'} ${book.title}`),
          h('span', { style: styles.meta }, `${book.done}/${book.chapters} ${t('book.chapters')}`),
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

    /** 目录：章节列表，点开读原文；返回目录时定位到刚读的章节。 */
    function BookChapters({ id, t, workspaceId, library, askAI }) {
      const [book, setBook] = useState(null)
      const [chapter, setChapter] = useState(null)
      const [lastNo, setLastNo] = useState(null)
      const listRef = useRef(null)

      useEffect(() => {
        let live = true
        fetch(`/readkit/api/book?id=${encodeURIComponent(id)}`)
          .then(response => response.json())
          .then(data => { if (live) setBook(data) })
          .catch(() => {})
        return () => { live = false }
      }, [id])

      useEffect(() => {
        if (chapter !== null || lastNo === null) return
        const row = listRef.current?.querySelector(`[data-chapter="${lastNo}"]`)
        if (!row) return
        row.scrollIntoView({ block: 'center' })
        row.focus({ preventScroll: true })
      }, [chapter, lastNo, book])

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
          workspaceId,
          library,
          askAI,
          prevChapter,
          nextChapter,
          chapterPosition: index >= 0 ? `${index + 1} / ${toc.length}` : '',
          onSwitch: (nextNo) => {
            setLastNo(nextNo)
            setChapter(nextNo)
          },
          onBack: () => setChapter(null),
        })
      }
      if (book === null) return h('div', { style: styles.note }, t('shelf.loading'))

      return h('div', { ref: listRef }, (book.toc ?? []).map(item => h(Row, {
        key: item.no,
        chapterNo: item.no,
        current: item.no === lastNo,
        onClick: () => {
          setLastNo(item.no)
          setChapter(item.no)
        },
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
        h('span', { style: styles.title }, `${item.done ? '✅' : '⬜'} ${item.title}`),
        h('span', { style: styles.meta }, String(item.chars)),
      )))
    }

    /** 阅读器：一章原文，可切上下章，并可一键新开对话让 AI 帮读这一章。 */
    function Reader({
      id, no, t, onBack, bookTitle, chapterTitle, chapterChars,
      workspaceId, library, askAI, prevChapter, nextChapter, chapterPosition, onSwitch,
    }) {
      const [result, setResult] = useState(null)
      const [asking, setAsking] = useState(false)
      const [askError, setAskError] = useState('')
      const aliveRef = useRef(true)
      const latestNo = useRef(no)
      const askToken = useRef(0)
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
          .then(response => response.json())
          .then(value => { if (live) setResult({ ...(value ?? {}), no }) })
          .catch(() => { if (live) setResult({ no, error: t('error') }) })
        return () => { live = false }
      }, [id, no])

      useEffect(() => {
        askToken.current += 1
        setAsking(false)
        setAskError('')
        if (bodyRef.current) bodyRef.current.scrollTop = 0
        readerRef.current?.scrollIntoView({ block: 'start' })
      }, [no])

      async function ask() {
        if (asking) return
        setAskError('')
        if (!workspaceId || !library) {
          setAskError(t('ask.unavailable'))
          return
        }
        if (typeof askAI !== 'function') {
          setAskError(t('ask.failed'))
          return
        }
        const token = ++askToken.current
        setAsking(true)
        try {
          const prompt = fill(t('ask.prompt'), {
            book: bookTitle ?? id,
            no,
            title: chapterTitle ?? '',
            dir: joinPath(library, id),
            chars: chapterChars ?? 0,
          })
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
        } finally {
          if (askToken.current === token) setAsking(false)
        }
      }

      const data = result && result.no === no ? result : null
      const title = data?.title ?? chapterTitle ?? ''
      return h('div', { style: styles.root, ref: readerRef },
        h('div', { style: { ...styles.bar, borderBottom: 'none', paddingBottom: 4 } },
          h(Row, { onClick: onBack, extraStyle: styles.back }, h('span', null, t('reader.back'))),
          h('span', {
            title,
            style: { ...styles.title, color: 'var(--dsw-alias-label-secondary, #555)' },
          }, title),
          h('button', {
            type: 'button',
            disabled: asking,
            'aria-busy': Boolean(asking),
            title: t('ask.title'),
            onClick: ask,
            style: { ...styles.ask, ...(asking ? styles.askBusy : {}) },
          }, asking ? t('ask.busy') : t('ask.button')),
        ),
        h('div', { style: styles.navRow },
          h('button', {
            type: 'button',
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
            'aria-disabled': nextChapter ? undefined : true,
            title: nextChapter?.title ?? '',
            onClick: () => {
              if (nextChapter) onSwitch(nextChapter.no)
            },
            style: { ...styles.navButton, ...(nextChapter ? {} : styles.navButtonOff) },
          }, t('reader.next')),
        ),
        askError ? h('div', { style: styles.error, role: 'alert' }, askError) : null,
        h('div', { style: styles.body, ref: bodyRef },
          data === null
            ? h('div', { style: styles.note }, t('reader.loading'))
            : data.error
              ? h('div', { style: styles.error }, `${t('error')}: ${data.error}`)
              : h('pre', { style: styles.text }, data.text),
        ),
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
