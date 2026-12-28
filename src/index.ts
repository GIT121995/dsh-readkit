/**
 * readkit — 读书工具集（Host 端）。
 *
 * 三个职责：
 * 1. 注册阅读工具。文本与基础命令走 Node，复杂格式、页面渲染与其余正则检索复用 Python。
 * 2. 给右侧栏的「读书库」面板提供数据接口（GET /readkit/api/*）、插图本只读页面接口与上传入库接口
 *    （POST /readkit/api/import）。
 * 3. 注册 readkit-translate / readkit-illustrate 运行时技能。
 *
 * 工具对象直接使用规范化后的形状（JSON Schema 参数 + 声明式输出），
 * 不依赖任何运行时包；书库接口只用 Node 内置模块。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Config, Host, Handler, Lookup, Reading, Edition } from './host.js'
import type { BookMeta } from './contracts.js'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBook, stageUpload, supportedUpload, uploadFileName } from './book-import.js'
import { chapterEntry, detectLanguage, readChapterAt, sha256Hex, readDone, bookDir, listBooks, readBook, searchBook, parseMarkdownParts, forgetBook } from './library-index.js'
import { readingKeys, shelfReading, saveReading } from './reading.js'

export const name = 'readkit'
export const inject = ['tools', 'webServer', 'skills']

const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_READKIT_ROOT = path.join(PACKAGE_ROOT, 'readkit')

async function callPython(config: Pick<Config, 'root' | 'python'>, argv: string[], signal?: AbortSignal, timeout?: number) {
  const bridge = await import('./python.js')
  return bridge.callPython(config, argv, signal, timeout)
}

async function executeEdition(config: Config, kind: 'translate' | 'illustrate', args: Edition, signal?: AbortSignal) {
  const { runEdition } = await import('./editions.js')
  return runEdition(config, kind, args, signal)
}

async function ingest(config: Config, file: string, signal?: AbortSignal) {
  return importBook(config, file, signal, (argv, abort, timeout) => callPython(config, argv, abort, timeout))
}

const READ_ACTIONS = ['ingest', 'toc', 'stat', 'search', 'show', 'progress', 'next', 'feynman']
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
const BOOKMARKS_BODY_LIMIT = 64 * 1024

/**
 * 访问 DSH 可选服务（llm / agentDefaultModel / textToSpeech）。
 * ctx.get 不存在或服务缺失时返回 undefined，不影响插件加载。
 */
const getService: Lookup = (ctx: Pick<Host, 'get'>, name) => {
  try {
    return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

async function executeReading(config: Config, args: Reading, signal?: AbortSignal) {
  const { action } = args
  if (action === 'ingest') return ingest(config, args.file, signal)
  if (!READ_ACTIONS.includes(action)) throw new Error('未知 action：' + action)
  const { book } = args
  if (!book) throw new Error(action + ' 需要 book 参数')
  if (action === 'show' && !args.chapter) throw new Error('show 需要 chapter 参数（章节号或标题片段）')
  if (action === 'search' && !args.query) throw new Error('search 需要 query 参数')
  const { runBookTool } = await import('./book-tools.js')
  return runBookTool(args, config.root, readDone, signal,
    () => callPython(config, ['search', book, args.action === 'search' ? args.query : '', '--max', '20'], signal))
}

function readChapter(library: string, id: string, no: number) {
  return readChapterAt(bookDir(library, id), no)
}

/**
 * GET / HEAD /readkit/editions?id=<book>&edition=<edition>：只读提供就绪插图本 HTML。
 */
async function handleIllustrationEdition(req: IncomingMessage, res: ServerResponse, config: Config) {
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
    const { illustratedHtml } = await import('./editions.js')
    const html = await illustratedHtml(dir, edition)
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
    const details = failure(error)
    const status = details.status ?? (details.code === 'ENOENT' ? 404 : 400)
    try {
      if (!res.headersSent) sendNodeJson(res, status, { ok: false, error: briefError(error) })
      else if (!res.writableEnded) res.end()
    } catch {
      // 连接已断开
    }
  }
}

/**
 * 读取 Node 请求体；超过上限后排空剩余数据并报错。
 */
function readBody(req: IncomingMessage, limit: number, tooLargeMessage = '文件超过 50 MB') {
  return new Promise<Buffer>((resolve, reject: (reason: Error) => void) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    function cleanup() {
      req.removeListener?.('data', onData)
      req.removeListener?.('end', onEnd)
      req.removeListener?.('aborted', onAborted)
      req.removeListener?.('error', onError)
    }
    function onData(chunk: Buffer) {
      if (tooLarge) return
      size += chunk.length
      if (size > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    }
    function onEnd() {
      cleanup()
      if (!tooLarge) return resolve(Buffer.concat(chunks, size))
      const error: NodeJS.ErrnoException = new Error(tooLargeMessage)
      error.code = 'TOO_LARGE'
      reject(error)
    }
    function onError(error: Error) {
      cleanup()
      chunks.length = 0
      reject(error)
    }
    function onAborted() {
      // IncomingMessage can emit ECONNRESET after the aborted event.
      req.once?.('error', () => {})
      onError(new Error('上传中断'))
    }
    req.on('error', onError)
    req.on('aborted', onAborted)
    req.on('end', onEnd)
    req.on('data', onData)
  })
}

/** 回复一个 JSON 响应（Node http handler 用）。 */
function sendNodeJson(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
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

function failure(error: unknown): { status?: number, code?: string } {
  if (!error || typeof error !== 'object') return {}
  return {
    status: 'status' in error && typeof error.status === 'number' ? error.status : undefined,
    code: 'code' in error && typeof error.code === 'string' ? error.code : undefined,
  }
}

/** 只把错误的最后一行给面板，避免整段 traceback 撑满提示区。 */
function briefError(error: unknown) {
  const text = (error instanceof Error ? error.message : String(error)).trim()
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const line = lines[lines.length - 1] ?? text
  return line.length > 240 ? `${line.slice(0, 240)}…` : line
}

/**
 * 同步注册 readkit 的运行时技能。优先读取英文技能文件 SKILL.en.md，
 * 读取失败时回退到 SKILL.md；两者都缺失或没有 skills 服务时跳过，
 * 不能影响插件加载；旧 fake ctx（无 skills / 无 inject）也能正常 apply。
 */
function registerRuntimeSkills(ctx: Host, root: string) {
  const registerAll = (target: Pick<Host, 'skills'>) => {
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

/**
 * /readkit/api/remove 精确路由：POST / DELETE，查询参数 id=书目录名。
 * 只删除书库内的副本（含派生文件），不触碰源文件。
 */
async function handleRemove(req: IncomingMessage, res: ServerResponse, config: Config) {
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
      const { code } = failure(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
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
      const { code } = failure(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        sendNodeJson(res, 404, { ok: false, error: 'book not found' })
        return
      }
      throw error
    }
    const { removeBook } = await import('./removal.js')
    await removeBook(config.library, dir, async book => {
      const meta: BookMeta = JSON.parse(await readFile(path.join(book, '00_meta.json'), 'utf8'))
      return readingKeys(book, meta).edition
    })
    forgetBook(dir)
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
 */
async function handleBookmarks(req: IncomingMessage, res: ServerResponse, config: Config) {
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
      const { bookmarks } = await import('./bookmarks.js')
      sendNodeJson(res, 200, { bookmarks: await bookmarks(library, id) })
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
      let body: Record<string, unknown>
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
      const { putBookmark } = await import('./bookmarks.js')
      const bookmark = await putBookmark(library, id, dir, () => chapterEntry(dir, Number(body.no)), body.offset)
      if (!bookmark) {
        sendNodeJson(res, 404, { ok: false, error: 'chapter not found' })
        return
      }
      sendNodeJson(res, 200, { ok: true, bookmark })
      return
    }
    const id = params.get('id') ?? ''
    bookDir(library, id)
    const rawNo = params.get('no')
    const no = rawNo === null || rawNo === '' ? Number.NaN : Number(rawNo)
    const { deleteBookmark } = await import('./bookmarks.js')
    sendNodeJson(res, 200, { ok: true, ...await deleteBookmark(library, id, no) })
  } catch (error) {
    const { status, code } = failure(error)
    sendNodeJson(res, status === 500 || code ? 500 : 400, { ok: false, error: briefError(error) })
  }
}

/**
 * POST /readkit/api/import?name=<文件名>：请求体是原始文件字节。
 * 本地文本与其他格式共用暂存、发布和错误响应约定。
 */
async function handleImport(req: IncomingMessage, res: ServerResponse, config: Config) {
  try {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'cache-control': 'no-store' })
      res.end('method not allowed')
      return
    }
    const params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
    if (params.has('scan')) {
      if (req.headers['content-type'] !== 'application/json') return sendNodeJson(res, 415, { ok: false })
      try {
        const { changeScan } = await import('./scans.js')
        const job = await changeScan(config, params.get('scan') ?? '', params.get('action') ?? '')
        return sendNodeJson(res, 200, { ok: true, job })
      } catch (error) {
        return sendNodeJson(res, 409, { ok: false, error: briefError(error) })
      }
    }
    const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (contentType !== 'application/octet-stream') {
      sendNodeJson(res, 415, { ok: false, code: 'BAD_CONTENT_TYPE', error: '请求格式不正确' })
      return
    }
    const name = uploadFileName(params.get('name'))
    if (!name || !supportedUpload(name)) {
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
    // Catch a disconnect while the staging directory is being created.
    const onError = () => {}
    req.on('error', onError)
    let tmpDir
    try {
      const imports = path.join(config.library, '.readkit', 'imports')
      await mkdir(imports, { recursive: true })
      tmpDir = await mkdtemp(path.join(imports, 'job-'))
      const file = path.join(tmpDir, name)
      const failure = await stageUpload(req, file, MAX_UPLOAD_BYTES)
      if (failure) {
        sendNodeJson(res, failure.code === 'TOO_LARGE' ? 413 : 400, { ok: false, ...failure })
        return
      }
      if (params.get('async') === '1' && /\.pdf$/i.test(name)) {
        const { startScan } = await import('./scans.js')
        const job = await startScan(config, tmpDir, name)
        tmpDir = undefined
        return sendNodeJson(res, 202, { ok: true, job })
      }
      let output
      try {
        output = await ingest(config, file)
      } catch (error) {
        // Timeout and cancellation reasons may have a read-only code.
        const message = briefError(error)
        const code = message.startsWith('NO_TEXT:') ? 'NO_TEXT' : 'INGEST_FAILED'
        sendNodeJson(res, 400, { ok: false, code, error: message })
        return
      }
      const marker = output.lastIndexOf('\nREADKIT_ID=')
      if (marker < 0) throw new Error('Missing published book ID')
      const id: unknown = JSON.parse(output.slice(marker + '\nREADKIT_ID='.length))
      output = output.slice(0, marker).trimEnd()
      const dir = bookDir(config.library, id)
      const meta: BookMeta & { extract: { ocr?: unknown, scanned?: boolean } } = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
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
        code: 'IMPORT_FAILED',
        error: briefError(error),
      })
    } finally {
      req.off('error', onError)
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
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

// The first request creates one handler per plugin instance. Parallel first
// requests share the same jobs and cancellation state.
function lazyHandler(load: () => Promise<Handler>): Handler {
  let pending: Promise<Handler> | undefined
  return async (req, res) => {
    pending ??= load().catch((error: unknown) => { pending = undefined; throw error })
    const handler = await pending
    if (!req.aborted && !res.destroyed) return handler(req, res)
  }
}

/**
 * 注册读书工具与书库接口。
 */
export function apply(ctx: Host, config: Partial<Omit<Config, 'lifetime'>> = {}) {
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'readkit: stop model work')
  const root = path.resolve(config.root ?? DEFAULT_READKIT_ROOT)
  const resolved = {
    root,
    lifetime: lifetime.signal,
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
      return { text: await executeReading(resolved, args, exec?.signal) }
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
      const text = await executeEdition(resolved, 'translate', args, exec?.signal)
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
      const text = await executeEdition(resolved, 'illustrate', args, exec?.signal)
      return { text }
    },
  })

  // 只读书库接口：右侧栏面板用它渲染书架与原文。
  const reports: { at: string, step: string, msg: string }[] = []
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/readkit/api',
    resource: async (request) => {
      const url = new URL(request.url)
      const tail = url.pathname.slice('/readkit/api'.length).replace(/^\/+/, '')
      const params = url.searchParams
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
        if (tail === 'scans' || tail === 'scan') {
          const { listScans, scanPage } = await import('./scans.js')
          if (tail === 'scans') return json({ jobs: await listScans(resolved) })
          const value = await scanPage(resolved, params.get('id') ?? '', Number(params.get('page')), params.has('text'))
          if (params.has('text')) return json({ text: value })
          return new Response(value, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } })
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
          const id = params.get('id') ?? ''
          const { listIllustratedEditions } = await import('./editions.js')
          return json(await listIllustratedEditions(bookDir(resolved.library, id), id))
        }
        if (tail === 'search') {
          const id = params.get('id') ?? ''
          const query = (params.get('q') ?? '').trim()
          const parsedLimit = Number(params.get('limit'))
          const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1
            ? Math.min(200, Math.floor(parsedLimit))
            : 100
          return json(await searchBook(bookDir(resolved.library, id), query, limit))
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

  function bookPost(limit: number, run: (dir: string, body: Record<string, unknown>) => Promise<object>): Handler {
    return async (req, res) => {
      if (req.method !== 'POST') return sendNodeJson(res, 405, { ok: false }, { allow: 'POST' })
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (type !== 'application/json') return sendNodeJson(res, 415, { ok: false })
      let body: Record<string, unknown>, dir: string
      try {
        body = JSON.parse((await readBody(req, limit, 'Request too large')).toString('utf8'))
        dir = bookDir(resolved.library, body.id)
      } catch (error) {
        return sendNodeJson(res, failure(error).code === 'TOO_LARGE' ? 413 : 400, { ok: false })
      }
      try {
        sendNodeJson(res, 200, { ok: true, ...await run(dir, body) })
      } catch (error) {
        const { status, code } = failure(error)
        sendNodeJson(res, status ?? (code === 'ENOENT' ? 404 : 500), { ok: false })
      }
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/reading',
    handler: bookPost(1024 * 1024, async (dir, body) => ({
      updated: await saveReading(resolved.library, dir, body),
    })),
  }), 'readkit: local reading progress')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/retell',
    handler: bookPost(32 * 1024, async (dir, body) => {
      const { retell } = await import('./retell.js')
      return retell(resolved.library, dir, body,
        no => readChapterAt(dir, no),
        async options => {
          const { callLlm } = await import('./studio-llm.js')
          return callLlm(ctx, getService, { ...options, signal: lifetime.signal })
        })
    }),
  }), 'readkit: chapter retelling')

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
  const learningHandler = lazyHandler(async () => {
    const { createLearningHandler } = await import('./learning.js')
    return createLearningHandler(ctx, resolved, {
      getService,
      parseMarkdownParts,
      detectLanguage,
      sha256Hex,
      readBody,
      sendNodeJson,
      briefError,
    })
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/readkit/api/learning',
    handler: learningHandler,
  }), 'readkit: learning api')

  // 面板内 AI（Ask / 翻译 / 插图任务）：单一精确路由，按请求读取 DSH 可选服务与书库。
  const studioHandler = lazyHandler(async () => {
    const { createStudioHandler } = await import('./studio.js')
    return createStudioHandler(ctx, resolved, {
      getService,
      publish: async (book, request) => (await import('./editions.js')).publishEdition(book, request),
      initPanel: (kind, args, signal) => executeEdition(resolved, kind, { ...args, action: 'init' }, signal),
      readChapter,
      bookDir,
      parseMarkdownParts,
      detectLanguage,
      sha256Hex,
      readBody,
      sendNodeJson,
      briefError,
    })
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
