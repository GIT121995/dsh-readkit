/**
 * readkit — 读书工具集（Host 端）。
 *
 * 三个职责：
 * 1. 把本地 readkit.py 暴露成模型工具（readkit / readkit_pages / readkit_translate / readkit_illustrate）。
 * 2. 给右侧栏的「读书库」面板提供数据接口（GET /readkit/api/*）、插图本只读页面接口与上传入库接口
 *    （POST /readkit/api/import）。
 * 3. 注册 readkit-translate / readkit-illustrate 运行时技能。
 *
 * 工具对象直接使用规范化后的形状（JSON Schema 参数 + 声明式输出），
 * 不依赖任何运行时包；书库接口只用 Node 内置模块。
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readingKeys, shelfReading, saveReading, removeReading } from './reading.js'
import { createLearningHandler } from './learning.js'
import { createStudioHandler } from './studio.js'

export const name = 'readkit'
export const inject = ['tools', 'webServer', 'skills']

const run = promisify(execFile)
const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_READKIT_ROOT = path.join(PACKAGE_ROOT, 'readkit')

/**
 * 调用 readkit.py 并返回标准输出。
 * @param {{root: string, python: string}} config
 * @param {string[]} argv - readkit 子命令参数
 * @param {AbortSignal} [signal]
 * @param {number} [timeout]
 * @returns {Promise<string>}
 */
async function callPython(config, argv, signal, timeout = 240_000) {
  const script = path.join(config.root, 'readkit.py')
  try {
    const { stdout } = await run(config.python, [script, ...argv], {
      cwd: config.root,
      timeout,
      signal,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    })
    return stdout.trim()
  } catch (error) {
    const detail = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim()
    throw new Error(detail || error.message)
  }
}

const READ_ACTIONS = ['ingest', 'toc', 'stat', 'search', 'show', 'progress', 'next', 'feynman']
const UPLOAD_EXTENSIONS = new Set([
  '.epub', '.pdf', '.docx', '.txt', '.md', '.markdown',
  '.html', '.htm', '.xhtml', '.mobi', '.azw3', '.fb2',
])
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
const BOOKMARKS_BODY_LIMIT = 64 * 1024
const IMPORT_TIMEOUT = 1_800_000

/**
 * 访问 DSH 可选服务（llm / agentDefaultModel / textToSpeech）。
 * ctx.get 不存在或服务缺失时返回 undefined，不影响插件加载。
 * @param {any} ctx
 * @param {string} name
 */
function getService(ctx, name) {
  try {
    return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/** 面板搜索的章节文本缓存：键为 library + 书 id，签名取 00_meta.json 的 mtime/size。 */
const bookTextCache = new Map()

function clearBookTextCache() {
  bookTextCache.clear()
}

/**
 * 把一次工具调用翻译成 readkit 的命令行参数。
 * @param {Record<string, unknown>} args
 * @param {string} library
 * @returns {string[]}
 */
function toArgv(args, library) {
  const { action, file, book, query, chapter, head, lang } = args
  switch (action) {
    case 'ingest':
      if (!file) throw new Error('ingest 需要 file 参数（书籍文件的绝对路径）')
      return ['ingest', file, '--out', library, '--report-id']
    case 'search':
      if (!book) throw new Error('search 需要 book 参数（书目录）')
      if (!query) throw new Error('search 需要 query 参数')
      return ['search', book, query, '--max', '20']
    case 'show': {
      if (!book) throw new Error('show 需要 book 参数')
      if (!chapter) throw new Error('show 需要 chapter 参数（章节号或标题片段）')
      const argv = ['show', book, String(chapter), '--head', String(head ?? 8000)]
      if (lang) argv.push('--lang', String(lang))
      return argv
    }
    case 'feynman':
      if (!book) throw new Error('feynman 需要 book 参数')
      return ['feynman', book, chapter ? String(chapter) : '']
    case 'toc':
    case 'stat':
    case 'progress':
    case 'next':
      if (!book) throw new Error(`${action} 需要 book 参数`)
      return [action, book]
    default:
      throw new Error(`未知 action：${String(action)}`)
  }
}

/**
 * 把 readkit_translate 工具参数翻译成 readkit.py 的命令行参数。
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
function toTranslateArgv(args) {
  const { action, book, chapter, file, glossaryFile } = args
  if (!book) throw new Error('readkit_translate 需要 book 参数（书目录绝对路径）')
  switch (action) {
    case 'init':
      if (!chapter) throw new Error('readkit_translate init 需要 chapter 参数（章节号或标题片段）')
      return ['translate', 'init', String(book), String(chapter)]
    case 'publish': {
      if (!chapter) throw new Error('readkit_translate publish 需要 chapter 参数（章节号或标题片段）')
      if (!file) throw new Error('readkit_translate publish 需要 file 参数（译文 Markdown 绝对路径）')
      const argv = ['translate', 'publish', String(book), String(chapter), '--file', String(file)]
      if (glossaryFile) argv.push('--glossary-file', String(glossaryFile))
      return argv
    }
    case 'list':
      return ['translate', 'list', String(book)]
    default:
      throw new Error(`未知 translate action：${String(action)}`)
  }
}

/**
 * 把 readkit_illustrate 工具参数翻译成 readkit.py 的命令行参数。
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
function toIllustrateArgv(args) {
  const { action, book, chapter, edition, file, title, mode, style, figures } = args
  if (!book) throw new Error('readkit_illustrate 需要 book 参数（书目录绝对路径）')
  switch (action) {
    case 'init': {
      if (!chapter) throw new Error('readkit_illustrate init 需要 chapter 参数（章节号或标题片段）')
      const argv = ['illustrate', 'init', String(book), String(chapter)]
      if (title) argv.push('--title', String(title))
      if (mode) argv.push('--mode', String(mode))
      if (style) argv.push('--style', String(style))
      return argv
    }
    case 'publish': {
      if (!edition) throw new Error('readkit_illustrate publish 需要 edition 参数（版本号，例如 05-v1）')
      if (!file) throw new Error('readkit_illustrate publish 需要 file 参数（单文件 HTML 绝对路径）')
      const argv = ['illustrate', 'publish', String(book), String(edition), '--file', String(file)]
      if (figures !== undefined && figures !== null) argv.push('--figures', String(figures))
      if (title) argv.push('--title', String(title))
      return argv
    }
    case 'list':
      return ['illustrate', 'list', String(book)]
    default:
      throw new Error(`未知 illustrate action：${String(action)}`)
  }
}

/**
 * 解析书库中的一个书目录；拒绝任何跳出书库的 id。
 * @param {string} library
 * @param {string} id
 * @returns {string}
 */
function bookDir(library, id) {
  if (typeof id !== 'string' || id.length === 0 || id !== path.basename(id) || id.includes('..')) {
    throw new Error('invalid book id')
  }
  return path.join(library, id)
}

/**
 * 已读章节集合：notes/ 下按 NN 前缀计数，费曼讲稿要求真写过内容。
 * @param {string} dir - 书目录
 * @returns {Promise<Set<number>>}
 */
async function readDone(dir) {
  const done = new Set()
  let files
  try {
    files = await readdir(path.join(dir, 'notes'))
  } catch {
    return done
  }
  for (const file of files) {
    if (!file.endsWith('.md')) continue
    const match = /^(\d+)/.exec(file)
    if (!match) continue
    const no = Number(match[1])
    if (!file.includes('_讲稿_')) {
      done.add(no)
      continue
    }
    try {
      const text = await readFile(path.join(dir, 'notes', file), 'utf8')
      const body = text.split('## 3 分钟版')[1]?.split('## 类比')[0] ?? ''
      if (body.trim().length > 50) done.add(no)
    } catch {
      // 空讲稿模板不计入
    }
  }
  return done
}

/**
 * 书库总览。
 * @param {string} library
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
async function listBooks(library, records) {
  let entries
  try {
    entries = await readdir(library, { withFileTypes: true })
  } catch {
    return []
  }
  const books = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const dir = path.join(library, entry.name)
      const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
      const done = await readDone(dir)
      const { readingKey, edition } = readingKeys(dir, meta)
      books.push({
        readingKey,
        reading: records?.[edition] ?? null,
        id: entry.name,
        title: meta.book ?? entry.name,
        chars: meta.chars ?? 0,
        chapters: meta.chapters ?? (meta.toc?.length ?? 0),
        done: (meta.toc ?? []).filter(chapter => done.has(chapter.no)).length,
      })
    } catch {
      // 不是 readkit 书目录，跳过
    }
  }
  return books.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh'))
}

/**
 * 单本书的目录与进度。
 * @param {string} library
 * @param {string} id
 */
async function readBook(library, id) {
  const dir = bookDir(library, id)
  const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
  const done = await readDone(dir)
  const book = {
    id,
    title: meta.book ?? id,
    chars: meta.chars ?? 0,
    chapters: meta.chapters ?? 0,
    toc: (meta.toc ?? []).map(chapter => ({ ...chapter, done: done.has(chapter.no) })),
  }
  // 打开目录时顺手预取章节文本，面板里第一次搜索就命中缓存。
  void loadBookForSearch(library, id).catch(() => {})
  return book
}

/**
 * 一章原文。
 * @param {string} library
 * @param {string} id
 * @param {number} no
 */
async function readChapter(library, id, no) {
  const book = await readBook(library, id)
  const chapter = book.toc.find(item => item.no === Number(no))
  if (!chapter) return undefined
  const dir = bookDir(library, id)
  const file = path.join(dir, 'chapters', path.basename(String(chapter.file)))
  const bytes = await readFile(file)
  const text = bytes.toString('utf8')
  const sourceHash = sha256Hex(bytes)
  const { blocks } = parseMarkdownParts(text)
  const translation = await readChapterTranslation(dir, chapter, blocks, sourceHash)
  return {
    no: chapter.no,
    title: chapter.title,
    chars: chapter.chars,
    text,
    language: detectLanguage(text),
    blocks,
    translation,
  }
}

/** 每行起始字符下标；用于把 offset 快速换算成行号。 */
function lineStartOffsets(text) {
  const starts = [0]
  let index = text.indexOf('\n')
  while (index !== -1) {
    starts.push(index + 1)
    index = text.indexOf('\n', index + 1)
  }
  return starts
}

/** 二分查找 offset 所在的 1 基行号。 */
function lineNumberAt(starts, offset) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= offset) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

/**
 * 读取整本书的章节文本并缓存：一次并发读文件，后续搜索只扫描内存。
 * 00_meta.json 变化（重新入库）时签名改变，自动重读；导入流程也会清空缓存。
 * @param {string} library
 * @param {string} id
 * @returns {Promise<Array<{no: number, title: string, text: string, lineStarts: number[]}>>}
 */
async function loadBookForSearch(library, id) {
  const dir = bookDir(library, id)
  const metaPath = path.join(dir, '00_meta.json')
  const metaStat = await stat(metaPath)
  const signature = `${metaStat.mtimeMs}:${metaStat.size}:${metaStat.ctimeMs}`
  const key = `${library}\u0000${id}`
  const cached = bookTextCache.get(key)
  if (cached && cached.signature === signature) return cached.promise

  const promise = (async () => {
    const meta = JSON.parse(await readFile(metaPath, 'utf8'))
    const chapters = await Promise.all((meta.toc ?? []).map(async chapter => {
      const file = path.join(dir, 'chapters', path.basename(String(chapter.file)))
      try {
        const text = await readFile(file, 'utf8')
        return { no: chapter.no, title: chapter.title, text, lineStarts: lineStartOffsets(text) }
      } catch {
        return null
      }
    }))
    return chapters.filter(Boolean)
  })()
  bookTextCache.set(key, { signature, promise })
  try {
    return await promise
  } catch (error) {
    if (bookTextCache.get(key)?.promise === promise) bookTextCache.delete(key)
    throw error
  }
}

/**
 * 全书搜索：不区分大小写的字面量子串匹配，返回匹配位置与上下文。
 * @param {string} library
 * @param {string} id
 * @param {string} query - 已 trim 的查询词
 * @param {number} limit
 */
async function searchBook(library, id, query, limit) {
  bookDir(library, id)
  if (!query) return { query: '', total: 0, truncated: false, results: [] }
  const chapters = await loadBookForSearch(library, id)
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escaped, 'gi')
  const results = []
  let total = 0
  for (const chapter of chapters) {
    const { text, lineStarts } = chapter
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(text)) !== null) {
      total += 1
      if (results.length >= limit) continue
      const offset = match.index
      const length = match[0].length
      results.push({
        no: chapter.no,
        title: chapter.title,
        line: lineNumberAt(lineStarts, offset),
        offset,
        length,
        before: text.slice(Math.max(0, offset - 60), offset).replace(/\s+/g, ' ').slice(-40),
        match: match[0],
        after: text.slice(offset + length, offset + length + 60).replace(/\s+/g, ' ').slice(0, 40),
      })
    }
  }
  return { query, total, truncated: total > results.length, results }
}

// ---------------------------------------------------------------- 译文 / 插图本

const TRANSLATION_LANG = 'zh'
const ILLUSTRATED_EDITION_RE = /^[0-9]{2,}-v[0-9]+$/

/**
 * 按契约 1.1 切分 Markdown：首行可选 `# 标题`，其余按空行切成段落块。
 * 必须与 readkit.py 的 parse_markdown_parts 保持一致。
 * @param {unknown} raw
 * @returns {{title: string | null, blocks: string[]}}
 */
function parseMarkdownParts(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { title: null, blocks: [] }
  const lines = text.split('\n')
  let title = null
  const match = /^#\s+(.*)$/.exec(lines[0].trim())
  if (match) {
    title = match[1].trim()
    lines.shift()
  }
  const body = lines.join('\n')
  const blocks = body.split(/\n\s*\n/).map(block => block.trim()).filter(block => block.length > 0)
  return { title, blocks }
}

/**
 * 中文检测：与 readkit.py 的 detect_language 保持一致。
 * @param {unknown} text
 * @returns {'zh' | 'other'}
 */
function detectLanguage(text) {
  const value = String(text ?? '')
  const cjk = (value.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (value.match(/[A-Za-z]/g) ?? []).length
  const kana = (value.match(/[\u3040-\u30ff]/g) ?? []).length
  return cjk >= 20 && cjk >= latin && kana < 10 ? 'zh' : 'other'
}

/** @param {Buffer | Uint8Array} bytes */
function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 把相对路径解析到书目录内部；越界或空路径返回 null。
 * @param {string} dir
 * @param {unknown} relative
 * @returns {string | null}
 */
function resolveInsideBook(dir, relative) {
  const resolved = path.resolve(dir, String(relative ?? '').replace(/\\/g, '/'))
  const rel = path.relative(dir, resolved)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return resolved
}

/**
 * 章节译文信息：manifest ready 且译文文件可读时返回契约 3.3 结构，否则 null。
 * manifest / 译文缺失或损坏一律返回 null，不让接口 500。
 * @param {string} dir
 * @param {{no: number, file: string}} chapter
 * @param {string[]} sourceBlocks
 * @param {string} sourceHash
 */
async function readChapterTranslation(dir, chapter, sourceBlocks, sourceHash) {
  try {
    const manifest = JSON.parse(await readFile(
      path.join(dir, 'translations', TRANSLATION_LANG, '00_translation.json'),
      'utf8',
    ))
    const record = manifest?.chapters?.[String(chapter.no)]
    if (!record || typeof record !== 'object' || record.status !== 'ready') return null
    const fileName = path.basename(String(record.file ?? chapter.file ?? ''))
    if (!fileName) return null
    const bytes = await readFile(path.join(dir, 'translations', TRANSLATION_LANG, fileName))
    const parsed = parseMarkdownParts(bytes.toString('utf8'))
    if (parsed.title === null && parsed.blocks.length === 0) return null
    const translationHash = typeof record.translationHash === 'string' && record.translationHash
      ? record.translationHash
      : sha256Hex(bytes)
    const title = typeof record.titleZh === 'string' && record.titleZh.trim().length > 0
      ? record.titleZh
      : (parsed.title ?? '')
    const manifestBlocks = Number(record.blocks)
    return {
      lang: TRANSLATION_LANG,
      title,
      status: 'ready',
      sourceHash: typeof record.sourceHash === 'string' ? record.sourceHash : '',
      translationHash,
      stale: record.sourceHash !== sourceHash,
      aligned: parsed.blocks.length === sourceBlocks.length
        && Number.isFinite(manifestBlocks)
        && manifestBlocks === sourceBlocks.length,
      blocks: parsed.blocks,
    }
  } catch {
    return null
  }
}

/** 版本号里的递增数字；没有则返回 0。 */
function editionVersion(edition) {
  const match = /-v(\d+)$/.exec(String(edition ?? ''))
  return match ? Number(match[1]) : 0
}

/**
 * 列出书内所有就绪插图本（status ready 且 index.html 存在），并计算 stale。
 * @param {string} library
 * @param {string} id
 */
async function listIllustratedEditions(library, id) {
  const dir = bookDir(library, id)
  const bookMeta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
  const chapterFiles = new Map()
  for (const chapter of Array.isArray(bookMeta.toc) ? bookMeta.toc : []) {
    chapterFiles.set(Number(chapter.no), path.basename(String(chapter.file ?? '')))
  }
  const chapterHashCache = new Map()
  const chapterHash = async (no) => {
    const key = Number(no)
    if (chapterHashCache.has(key)) return chapterHashCache.get(key)
    let hash = null
    const file = chapterFiles.get(key)
    if (file) {
      try {
        hash = sha256Hex(await readFile(path.join(dir, 'chapters', file)))
      } catch {
        hash = null
      }
    }
    chapterHashCache.set(key, hash)
    return hash
  }
  let entries
  try {
    entries = await readdir(path.join(dir, 'illustrated'), { withFileTypes: true })
  } catch {
    entries = []
  }
  const editions = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const editionDir = path.join(dir, 'illustrated', entry.name)
      const meta = JSON.parse(await readFile(path.join(editionDir, 'meta.json'), 'utf8'))
      if (!meta || typeof meta !== 'object' || meta.status !== 'ready') continue
      try {
        await stat(path.join(editionDir, 'index.html'))
      } catch {
        continue
      }
      const currentChapterHash = await chapterHash(meta.chapterNo)
      const chapterStale = currentChapterHash === null || meta.chapterHash !== currentChapterHash
      let sourceStale = true
      const sourcePath = resolveInsideBook(dir, meta.sourceFile)
      if (sourcePath) {
        try {
          sourceStale = sha256Hex(await readFile(sourcePath)) !== meta.sourceHash
        } catch {
          sourceStale = true
        }
      }
      const edition = entry.name
      editions.push({
        edition,
        chapterNo: meta.chapterNo,
        chapterTitle: meta.chapterTitle ?? '',
        title: meta.title ?? '',
        mode: meta.mode ?? '',
        style: meta.style ?? '',
        textLang: meta.textLang ?? '',
        textSource: meta.textSource ?? '',
        status: 'ready',
        figures: meta.figures ?? 0,
        createdAt: meta.createdAt ?? '',
        updatedAt: meta.updatedAt ?? '',
        htmlBytes: meta.htmlBytes ?? 0,
        stale: chapterStale || sourceStale,
        url: `/readkit/editions?id=${encodeURIComponent(id)}&edition=${encodeURIComponent(edition)}`,
      })
    } catch {
      // 损坏的版本跳过
    }
  }
  editions.sort((a, b) => {
    const diff = Number(a.chapterNo) - Number(b.chapterNo)
    return diff !== 0 ? diff : editionVersion(a.edition) - editionVersion(b.edition)
  })
  return { editions }
}

/**
 * GET / HEAD /readkit/editions?id=<book>&edition=<edition>：只读提供就绪插图本 HTML。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{library: string}} config
 */
async function handleIllustrationEdition(req, res, config) {
  const method = req.method ?? ''
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'cache-control': 'no-store' })
    res.end()
    return
  }
  try {
    const params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
    const id = params.get('id') ?? ''
    const edition = params.get('edition') ?? ''
    const dir = bookDir(config.library, id)
    if (!ILLUSTRATED_EDITION_RE.test(edition)) throw new Error('invalid edition')
    try {
      await stat(path.join(dir, '00_meta.json'))
    } catch {
      const error = new Error('book not found')
      error.status = 404
      throw error
    }
    const editionDir = resolveInsideBook(path.join(dir, 'illustrated'), edition)
    if (!editionDir) throw new Error('invalid edition')
    let meta
    try {
      meta = JSON.parse(await readFile(path.join(editionDir, 'meta.json'), 'utf8'))
    } catch {
      const error = new Error('edition not found')
      error.status = 404
      throw error
    }
    if (!meta || typeof meta !== 'object' || meta.status !== 'ready') {
      const error = new Error('edition not ready')
      error.status = 404
      throw error
    }
    let html
    try {
      html = await readFile(path.join(editionDir, 'index.html'))
    } catch {
      const error = new Error('edition html not found')
      error.status = 404
      throw error
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy':
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'",
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-length': Buffer.byteLength(html),
    })
    if (method === 'HEAD') res.end()
    else res.end(html)
  } catch (error) {
    const status = error?.status ?? (error?.code === 'ENOENT' ? 404 : 400)
    try {
      if (!res.headersSent) sendNodeJson(res, status, { ok: false, error: briefError(error) })
      else if (!res.writableEnded) res.end()
    } catch {
      // 连接已断开
    }
  }
}

/**
 * 上传文件名：去掉目录与 Windows 非法字符，保留扩展名。
 * @param {unknown} raw
 * @returns {string}
 */
function uploadFileName(raw) {
  const name = path.basename(String(raw ?? '').replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
  if (!name) return ''
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length).replace(/[. ]+$/g, '').slice(0, 100)
  return `${stem || 'book'}${ext}`
}

/**
 * 读取 Node 请求体；超过上限后排空剩余数据并报错。
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit
 * @returns {Promise<Buffer>}
 */
function readBody(req, limit, tooLargeMessage = '文件超过 50 MB') {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      if (tooLarge) return
      size += chunk.length
      if (size > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!tooLarge) {
        resolve(Buffer.concat(chunks, size))
        return
      }
      const error = new Error(tooLargeMessage)
      error.code = 'TOO_LARGE'
      reject(error)
    })
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('上传中断')))
  })
}

/** 回复一个 JSON 响应（Node http handler 用）。 */
function sendNodeJson(res, status, value, headers = {}) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(body)
}

/** 只把 Python 报错的最后一行给面板，避免整段 traceback 撑满提示区。 */
function briefError(error) {
  const text = (error instanceof Error ? error.message : String(error)).trim()
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const line = lines[lines.length - 1] ?? text
  return line.length > 240 ? `${line.slice(0, 240)}…` : line
}

/**
 * 同步注册 readkit 的运行时技能。优先读取英文技能文件 SKILL.en.md，
 * 读取失败时回退到 SKILL.md；两者都缺失或没有 skills 服务时跳过，
 * 不能影响插件加载；旧 fake ctx（无 skills / 无 inject）也能正常 apply。
 * @param {any} ctx
 * @param {string} root - readkit 资源根目录
 */
function registerRuntimeSkills(ctx, root) {
  const registerAll = (target) => {
    const skills = target?.skills
    if (!skills || typeof skills.register !== 'function') return
    const entries = [
      {
        name: 'readkit-translate',
        dir: 'translate',
        description:
          'Translate a readkit chapter into Simplified Chinese with paragraph alignment. / 用于 readkit 外文章节的中文对齐译文：init 读取原文段落与术语表，逐段翻译，publish 校验段落对齐并落盘。',
      },
      {
        name: 'readkit-illustrate',
        dir: 'illustrate',
        description:
          'Create an illustrated edition for a readkit chapter. / 用于 readkit 章节的插图本（模板、SVG、单文件 HTML、发布校验）：init 选择文本源与版本，publish 校验单文件 HTML 并落盘。',
      },
    ]
    for (const entry of entries) {
      const base = path.resolve(root, entry.dir)
      try {
        let content
        try {
          content = readFileSync(path.join(base, 'SKILL.en.md'), 'utf8')
        } catch {
          content = readFileSync(path.join(base, 'SKILL.md'), 'utf8')
        }
        skills.register({
          name: entry.name,
          description: entry.description,
          source: 'runtime',
          provider: 'dsh-readkit',
          content,
          resourceBase: { kind: 'directory', path: base },
        })
      } catch {
        // 文件缺失或注册失败：跳过，不影响插件加载
      }
    }
  }
  let direct
  try {
    direct = ctx.skills
  } catch {
    direct = undefined
  }
  if (direct && typeof direct.register === 'function') {
    registerAll(ctx)
    return
  }
  // 可选等待 skills 服务：仅当 ctx.inject 可用时使用（真实 DSH 或带 inject 的测试 ctx）。
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['skills'], (scope) => registerAll(scope ?? ctx))
    } catch {
      // 没有 skills 服务：跳过
    }
  }
}

/** 书签文件：<library>/.readkit/bookmarks.json */
function bookmarksFile(library) {
  return path.join(library, '.readkit', 'bookmarks.json')
}

/** 读取全部书签；文件/目录不存在或内容损坏时按 {} 处理。 */
async function loadBookmarks(library) {
  try {
    const data = JSON.parse(await readFile(bookmarksFile(library), 'utf8'))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

/** 写入全部书签，必要时创建 .readkit 目录。 */
async function saveBookmarks(library, data) {
  const file = bookmarksFile(library)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(data, null, 2))
}

/** 对外只暴露约定的五个字段。 */
function pickBookmark(item) {
  return {
    no: item.no,
    title: item.title,
    offset: item.offset,
    excerpt: item.excerpt,
    createdAt: item.createdAt,
  }
}

/** 一本书的当前书签列表，按章节号升序。 */
function bookmarkList(data, id) {
  const list = Array.isArray(data[id]) ? data[id] : []
  return list
    .filter(item => item && typeof item === 'object')
    .map(pickBookmark)
    .sort((a, b) => Number(a.no) - Number(b.no))
}

/** 从书签文件中移除整本书的条目；文件不存在或没有条目时不创建、不报错。 */
async function removeBookmarkEntries(library, id) {
  const data = await loadBookmarks(library)
  if (!Object.prototype.hasOwnProperty.call(data, id)) return
  delete data[id]
  await saveBookmarks(library, data)
}

/** 清理学习缓存 generated 下属于这本书的键（id|...），保留其他缓存。 */
async function removeBookLearningCache(library, id) {
  const file = path.join(library, '.readkit', 'learning-cache.json')
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    // 缓存损坏可安全重建，不阻塞书目移除。
    return
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  const generated = data.generated
  if (!generated || typeof generated !== 'object' || Array.isArray(generated)) return
  const prefix = `${id}|`
  let changed = false
  for (const key of Object.keys(generated)) {
    if (key.startsWith(prefix)) {
      delete generated[key]
      changed = true
    }
  }
  if (!changed) return
  await writeFile(file, JSON.stringify(data, null, 2))
}

/**
 * /readkit/api/remove 精确路由：POST / DELETE，查询参数 id=书目录名。
 * 只删除书库内的副本（含派生文件），不触碰源文件。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{library: string}} config
 */
async function handleRemove(req, res, config) {
  try {
    const method = req.method ?? ''
    if (method !== 'POST' && method !== 'DELETE') {
      sendNodeJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST, DELETE' })
      return
    }
    let id
    try {
      id = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('id') ?? ''
    } catch {
      sendNodeJson(res, 400, { ok: false, error: 'invalid url' })
      return
    }
    if (
      typeof id !== 'string'
      || id.length === 0
      || id.startsWith('.')
      || id.includes('..')
      || id.includes('/')
      || id.includes('\\')
      || id.includes('\u0000')
      || id !== path.basename(id)
    ) {
      sendNodeJson(res, 400, { ok: false, error: 'invalid book id' })
      return
    }
    let dir
    try {
      dir = bookDir(config.library, id)
    } catch {
      sendNodeJson(res, 400, { ok: false, error: 'invalid book id' })
      return
    }
    let info
    try {
      info = await stat(dir)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        sendNodeJson(res, 404, { ok: false, error: 'book not found' })
        return
      }
      throw error
    }
    if (!info.isDirectory()) {
      sendNodeJson(res, 404, { ok: false, error: 'book not found' })
      return
    }
    try {
      const meta = await stat(path.join(dir, '00_meta.json'))
      if (!meta.isFile()) {
        sendNodeJson(res, 404, { ok: false, error: 'book not found' })
        return
      }
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        sendNodeJson(res, 404, { ok: false, error: 'book not found' })
        return
      }
      throw error
    }
    clearBookTextCache()
    await removeReading(config.library, dir, () => rm(dir, { recursive: true, force: true }))
    await removeBookmarkEntries(config.library, id)
    await removeBookLearningCache(config.library, id)
    sendNodeJson(res, 200, { ok: true, id })
  } catch (error) {
    try {
      if (!res.headersSent) {
        sendNodeJson(res, 500, { ok: false, error: briefError(error) })
      } else if (!res.writableEnded) {
        res.end()
      }
    } catch {
      // 连接已断开
    }
  }
}

/**
 * /readkit/api/bookmarks 精确路由：GET 读取、POST 新增/覆盖、DELETE 删除。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{library: string}} config
 */
async function handleBookmarks(req, res, config) {
  const method = req.method ?? ''
  if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
    sendNodeJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET, POST, DELETE' })
    return
  }
  let params
  try {
    params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
  } catch {
    sendNodeJson(res, 400, { ok: false, error: 'invalid url' })
    return
  }
  const { library } = config
  try {
    if (method === 'GET') {
      const id = params.get('id') ?? ''
      bookDir(library, id)
      const data = await loadBookmarks(library)
      sendNodeJson(res, 200, { bookmarks: bookmarkList(data, id) })
      return
    }
    if (method === 'POST') {
      const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (contentType !== 'application/json') {
        sendNodeJson(res, 400, { ok: false, error: 'content-type must be application/json' })
        return
      }
      let raw
      try {
        raw = await readBody(req, BOOKMARKS_BODY_LIMIT, '请求体超过 64 KB')
      } catch (error) {
        sendNodeJson(res, 400, { ok: false, error: briefError(error) })
        return
      }
      let body
      try {
        body = JSON.parse(raw.toString('utf8'))
      } catch {
        sendNodeJson(res, 400, { ok: false, error: 'invalid JSON body' })
        return
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendNodeJson(res, 400, { ok: false, error: 'invalid JSON body' })
        return
      }
      const id = typeof body.id === 'string' ? body.id : ''
      const dir = bookDir(library, id)
      const book = await readBook(library, id)
      const chapter = book.toc.find(item => item.no === Number(body.no))
      if (!chapter) {
        sendNodeJson(res, 404, { ok: false, error: 'chapter not found' })
        return
      }
      const file = path.join(dir, 'chapters', path.basename(String(chapter.file)))
      const text = await readFile(file, 'utf8')
      const rawOffset = Number(body.offset ?? 0)
      const offset = Math.min(
        text.length,
        Math.max(0, Number.isFinite(rawOffset) ? Math.round(rawOffset) : 0),
      )
      const excerptOf = value => value.replace(/\s+/g, ' ').trim().slice(0, 80)
      let excerpt = excerptOf(text.slice(offset, offset + 80))
      if (!excerpt) excerpt = excerptOf(text.slice(Math.max(0, offset - 80), offset))
      if (!excerpt) excerpt = String(chapter.title ?? '')
      const bookmark = {
        no: chapter.no,
        title: chapter.title,
        offset,
        excerpt,
        createdAt: new Date().toISOString(),
      }
      const data = await loadBookmarks(library)
      const current = Array.isArray(data[id]) ? data[id].filter(item => item && typeof item === 'object') : []
      const next = current.filter(item => Number(item.no) !== chapter.no)
      next.push(bookmark)
      next.sort((a, b) => Number(a.no) - Number(b.no))
      data[id] = next.map(pickBookmark)
      await saveBookmarks(library, data)
      sendNodeJson(res, 200, { ok: true, bookmark })
      return
    }
    const id = params.get('id') ?? ''
    bookDir(library, id)
    const rawNo = params.get('no')
    const no = rawNo === null || rawNo === '' ? Number.NaN : Number(rawNo)
    const data = await loadBookmarks(library)
    const current = Array.isArray(data[id]) ? data[id].filter(item => item && typeof item === 'object') : []
    const next = current.filter(item => Number(item.no) !== no)
    const removed = next.length !== current.length
    if (next.length === 0) delete data[id]
    else data[id] = next.map(pickBookmark).sort((a, b) => Number(a.no) - Number(b.no))
    await saveBookmarks(library, data)
    sendNodeJson(res, 200, { ok: true, removed, bookmarks: bookmarkList(data, id) })
  } catch (error) {
    sendNodeJson(res, 400, { ok: false, error: briefError(error) })
  }
}

/**
 * POST /readkit/api/import?name=<文件名>：请求体是原始文件字节。
 * 保存到临时目录后调用 readkit ingest；入库成功即清理临时文件。
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{root: string, python: string, library: string}} config
 */
async function handleImport(req, res, config) {
  try {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'cache-control': 'no-store' })
      res.end('method not allowed')
      return
    }
    const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (contentType !== 'application/octet-stream') {
      sendNodeJson(res, 415, { ok: false, code: 'BAD_CONTENT_TYPE', error: '请求格式不正确' })
      return
    }
    let name = ''
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      name = uploadFileName(url.searchParams.get('name') ?? '')
    } catch {
      name = ''
    }
    const ext = path.extname(name).toLowerCase()
    if (!name || !UPLOAD_EXTENSIONS.has(ext)) {
      sendNodeJson(res, 400, {
        ok: false,
        code: 'UNSUPPORTED_FORMAT',
        error: '不支持的格式；可用 EPUB / PDF / DOCX / TXT / MD / HTML / MOBI / AZW3 / FB2',
      })
      return
    }
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
      req.resume()
      sendNodeJson(res, 413, { ok: false, code: 'TOO_LARGE', error: '文件超过 50 MB' })
      return
    }
    let bytes
    try {
      bytes = await readBody(req, MAX_UPLOAD_BYTES)
    } catch (error) {
      sendNodeJson(res, error?.code === 'TOO_LARGE' ? 413 : 400, {
        ok: false,
        code: error?.code === 'TOO_LARGE' ? 'TOO_LARGE' : 'BAD_BODY',
        error: briefError(error),
      })
      return
    }
    if (bytes.length === 0) {
      sendNodeJson(res, 400, { ok: false, code: 'EMPTY_FILE', error: '文件为空' })
      return
    }

    let tmpDir
    try {
      const imports = path.join(config.root, '.imports')
      await mkdir(imports, { recursive: true })
      tmpDir = await mkdtemp(path.join(imports, 'job-'))
      const file = path.join(tmpDir, name)
      await writeFile(file, bytes)
      let output
      try {
        output = await callPython(config, toArgv({ action: 'ingest', file }, config.library), undefined, IMPORT_TIMEOUT)
      } catch (error) {
        if (briefError(error).startsWith('NO_TEXT:')) {
          sendNodeJson(res, 400, { ok: false, code: 'NO_TEXT', error: briefError(error) })
          return
        }
        if (error && typeof error === 'object') error.code = 'INGEST_FAILED'
        throw error
      } finally {
        clearBookTextCache()
      }
      const marker = output.lastIndexOf('\nREADKIT_ID=')
      if (marker < 0) throw new Error('Missing published book ID')
      const id = JSON.parse(output.slice(marker + '\nREADKIT_ID='.length))
      output = output.slice(0, marker).trimEnd()
      const dir = bookDir(config.library, id)
      const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
      const warnings = []
      if (meta.keptBoth) warnings.push('KEPT_BOTH')
      const ocr = meta.extract?.ocr
      if (meta.extract?.scanned && !ocr) warnings.push('SCANNED_PDF')
      if ((meta.chars ?? 0) < 500 && !ocr) warnings.push('LOW_TEXT')
      if (ocr) warnings.push('OCR_USED')
      const book = { id, title: meta.book, chars: meta.chars, chapters: meta.chapters, warnings }
      sendNodeJson(res, 200, { ok: true, book, output })
    } catch (error) {
      sendNodeJson(res, 400, {
        ok: false,
        code: error?.code === 'INGEST_FAILED' ? 'INGEST_FAILED' : 'IMPORT_FAILED',
        error: briefError(error),
      })
    } finally {
      if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  } catch (error) {
    try {
      if (!res.headersSent) {
        sendNodeJson(res, 500, { ok: false, code: 'INTERNAL', error: briefError(error) })
      } else if (!res.writableEnded) {
        res.end()
      }
    } catch {
      // 连接已断开
    }
  }
}

/** @param {unknown} value @param {number} [status] */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * 注册读书工具与书库接口。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{root?: string, python?: string, library?: string}} [config]
 */
export function apply(ctx, config = {}) {
  const root = path.resolve(config.root ?? DEFAULT_READKIT_ROOT)
  const resolved = {
    root,
    python: config.python ?? 'python',
    library: path.resolve(config.library ?? path.join(root, 'library')),
  }
  registerRuntimeSkills(ctx, root)

  ctx.tools.register({
    name: 'readkit',
    description:
      'Read books from a local library: import a file into chapters, search the whole book for a term, '
      + 'read one chapter, track progress, or generate a Feynman explanation draft. '
      + 'Prefer search over reading a whole book: it returns the original text with its chapter, not a summary.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: READ_ACTIONS,
          description:
            'ingest: import a file and split it into chapters. '
            + 'toc/stat/progress/next: inspect a book already in the library. '
            + 'search: find a term across the book, returns matches with chapter and line. '
            + 'show: print one chapter. feynman: create a study draft for the next unread chapter.',
        },
        file: { type: 'string', description: 'Absolute path of the book file. Used by ingest.' },
        book: { type: 'string', description: 'Absolute path of the book directory. Used by every action except ingest.' },
        query: { type: 'string', description: 'Regular expression to search for. Used by search.' },
        chapter: { type: 'string', description: 'Chapter number or a fragment of its title. Used by show and feynman.' },
        head: { type: 'integer', description: 'Maximum characters to print for show. Defaults to 8000.' },
        lang: {
          type: 'string',
          description: 'Language of a published translation to read with show, e.g. "zh". Used by show.',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      try {
        const timeout = args.action === 'ingest' ? IMPORT_TIMEOUT : undefined
        const text = await callPython(resolved, toArgv(args, resolved.library), exec?.signal, timeout)
        return { text }
      } finally {
        if (args.action === 'ingest') clearBookTextCache()
      }
    },
  })

  ctx.tools.register({
    name: 'readkit_pages',
    description:
      'Render pages of a scanned PDF to PNG files so they can be read as images directly, without OCR. '
      + 'Read the returned images to transcribe them; write the transcription to Markdown, then import it with readkit ingest.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        file: { type: 'string', description: 'Absolute path of the PDF.' },
        pages: { type: 'string', description: 'Page selection such as "1-14" or "2,5,9". Defaults to every page.' },
        longSide: { type: 'integer', description: 'Longest edge of each rendered image in pixels. Defaults to 2400.' },
      },
      required: ['file'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          images: { type: 'array', items: { type: 'string' } },
        },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const argv = ['render', args.file]
      if (args.pages) argv.push('--pages', args.pages)
      if (args.longSide) argv.push('--long-side', String(args.longSide))
      const text = await callPython(resolved, argv, exec?.signal, 600_000)
      const images = [...text.matchAll(/->\s+(\S+\.png)/g)].map(match => match[1])
      return { text, images }
    },
  })

  ctx.tools.register({
    name: 'readkit_translate',
    description:
      'Create, publish, or list a Simplified Chinese translation for a readkit book chapter. '
      + 'A translation must keep exactly one translated paragraph per original paragraph; publish validates '
      + 'alignment and stores source/translation hashes so stale translations can be detected. '
      + 'Load the readkit-translate skill from skills first for the required workflow and paragraph format. '
      + 'Actions: init (read source blocks, hashes, glossary and existing status), '
      + 'publish (validate and save a translated Markdown file), list (per-chapter status and staleness).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['init', 'publish', 'list'],
          description: 'init: register the chapter and inspect source blocks/glossary. publish: validate and save the translation. list: show translation status.',
        },
        book: { type: 'string', description: 'Absolute path of the book directory.' },
        chapter: { type: 'string', description: 'Chapter number or a fragment of its title. Used by init and publish.' },
        file: { type: 'string', description: 'Absolute path of the translated Markdown file. Used by publish.' },
        glossaryFile: {
          type: 'string',
          description: 'Optional absolute path of a glossary Markdown file to store with the translation. Used by publish.',
        },
      },
      required: ['action', 'book'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const text = await callPython(resolved, toTranslateArgv(args), exec?.signal)
      return { text }
    },
  })

  ctx.tools.register({
    name: 'readkit_illustrate',
    description:
      'Create, publish, or list an illustrated edition (a single self-contained HTML file with inline CSS/SVG) '
      + 'for a readkit chapter. Load the readkit-illustrate skill from skills first, use its templates to write '
      + 'the HTML file, then publish; publish rejects scripts and external resources and stores each edition '
      + 'under the book library without overwriting older versions. Actions: init, publish, list.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['init', 'publish', 'list'],
          description: 'init: choose text source and create a new draft edition. publish: validate and save the HTML. list: show editions.',
        },
        book: { type: 'string', description: 'Absolute path of the book directory.' },
        chapter: { type: 'string', description: 'Chapter number or a fragment of its title. Used by init.' },
        edition: { type: 'string', description: 'Edition identifier such as "05-v1". Used by publish.' },
        file: { type: 'string', description: 'Absolute path of the single-file HTML. Used by publish.' },
        title: { type: 'string', description: 'Optional edition title. Used by init and publish.' },
        mode: { type: 'string', enum: ['story', 'explainer'], description: 'Edition mode. Used by init.' },
        style: { type: 'string', description: 'Visual style name. Used by init.' },
        figures: { type: 'integer', description: 'Number of figures; defaults to counting <figure> elements. Used by publish.' },
      },
      required: ['action', 'book'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const text = await callPython(resolved, toIllustrateArgv(args), exec?.signal)
      return { text }
    },
  })

  // 只读书库接口：右侧栏面板用它渲染书架与原文。
  const reports = []
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/readkit/api',
    resource: async (request) => {
      const tail = new URL(request.url).pathname.slice('/readkit/api'.length).replace(/^\/+/, '')
      const params = new URL(request.url).searchParams
      try {
        if (tail === '' || tail === 'books') {
          const relative = path.relative(PACKAGE_ROOT, resolved.library)
          const inPackage = !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..'
          const records = await shelfReading(resolved.library)
          return json({
            books: await listBooks(resolved.library, records), library: resolved.library,
            inPackage, readingUnavailable: records === null,
          })
        }
        if (tail === 'book') {
          return json(await readBook(resolved.library, params.get('id') ?? ''))
        }
        if (tail === 'chapter') {
          const chapter = await readChapter(resolved.library, params.get('id') ?? '', Number(params.get('no')))
          if (!chapter) return json({ error: 'chapter not found' }, 404)
          return json(chapter)
        }
        if (tail === 'illustrated') {
          return json(await listIllustratedEditions(resolved.library, params.get('id') ?? ''))
        }
        if (tail === 'search') {
          const id = params.get('id') ?? ''
          const query = (params.get('q') ?? '').trim()
          const parsedLimit = Number(params.get('limit'))
          const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1
            ? Math.min(200, Math.floor(parsedLimit))
            : 100
          return json(await searchBook(resolved.library, id, query, limit))
        }
        if (tail === 'report') {
          reports.push({
            at: new Date().toISOString(),
            step: params.get('step') ?? '',
            msg: params.get('msg') ?? '',
          })
          if (reports.length > 100) reports.shift()
          return json({ ok: true })
        }
        if (tail === 'health') {
          return json({ reports, library: resolved.library })
        }
        return json({ error: 'not found' }, 404)
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), 'readkit: library api')

  // 上传入库要读请求体，只有 handler 路由能收到 POST（resource 路由只允许 GET/HEAD）。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/import',
    handler: (request, response) => handleImport(request, response, resolved),
  }), 'readkit: library import')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/reading',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendNodeJson(res, 405, { ok: false }, { allow: 'POST' })
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (type !== 'application/json') return sendNodeJson(res, 415, { ok: false })
      let body, dir
      try {
        body = JSON.parse((await readBody(req, 1024 * 1024, 'Reading data too large')).toString('utf8'))
        dir = bookDir(resolved.library, body.id)
      } catch (error) {
        return sendNodeJson(res, error.code === 'TOO_LARGE' ? 413 : 400, { ok: false })
      }
      try {
        const updated = await saveReading(resolved.library, dir, body)
        sendNodeJson(res, 200, { ok: true, updated })
      } catch (error) {
        sendNodeJson(res, error.status ?? (error.code === 'ENOENT' ? 404 : 500), { ok: false })
      }
    },
  }), 'readkit: local reading progress')

  // 书签的 GET / POST / DELETE 需要按方法分发并读取请求体，用精确 handler 路由。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/bookmarks',
    handler: (request, response) => handleBookmarks(request, response, resolved),
  }), 'readkit: bookmarks')

  // 移除书籍：POST / DELETE，只删书库副本与关联缓存，用精确 handler 路由。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/remove',
    handler: (request, response) => handleRemove(request, response, resolved),
  }), 'readkit: remove book')

  // 学习层（查词/生词本/FSRS 复习/注释与混读生成/TTS/导出）：单一精确路由，可选 DSH 服务按请求读取。
  const learningHandler = createLearningHandler(ctx, resolved, {
    getService,
    parseMarkdownParts,
    detectLanguage,
    sha256Hex,
    readBody,
    sendNodeJson,
    briefError,
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/learning',
    handler: learningHandler,
  }), 'readkit: learning api')

  // 面板内 AI（Ask / 翻译 / 插图任务）：单一精确路由，按请求读取 DSH 可选服务与书库。
  const studioHandler = createStudioHandler(ctx, resolved, {
    getService,
    callPython,
    readBook,
    readChapter,
    bookDir,
    parseMarkdownParts,
    detectLanguage,
    sha256Hex,
    readBody,
    sendNodeJson,
    briefError,
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/studio',
    handler: studioHandler,
  }), 'readkit: studio api')

  // 插图本 HTML 只读路由：GET/HEAD，严格版本名校验，就绪才服务。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/editions',
    handler: (request, response) => handleIllustrationEdition(request, response, resolved),
  }), 'readkit: illustrated editions')
}
