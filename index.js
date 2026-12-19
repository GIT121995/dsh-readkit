/**
 * readkit — 读书工具集（Host 端）。
 *
 * 两个职责：
 * 1. 把本地 readkit.py 暴露成模型工具（readkit / readkit_pages）。
 * 2. 给右侧栏的「读书库」面板提供数据接口（GET /readkit/api/*）和上传入库接口
 *    （POST /readkit/api/import）。
 *
 * 工具对象直接使用规范化后的形状（JSON Schema 参数 + 声明式输出），
 * 不依赖任何运行时包；书库接口只用 Node 内置模块。
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export const name = 'readkit'
export const inject = ['tools', 'webServer']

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
const IMPORT_TIMEOUT = 300_000

/**
 * 把一次工具调用翻译成 readkit 的命令行参数。
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
function toArgv(args) {
  const { action, file, book, query, chapter, head } = args
  switch (action) {
    case 'ingest':
      if (!file) throw new Error('ingest 需要 file 参数（书籍文件的绝对路径）')
      return ['ingest', file]
    case 'search':
      if (!book) throw new Error('search 需要 book 参数（书目录）')
      if (!query) throw new Error('search 需要 query 参数')
      return ['search', book, query, '--max', '20']
    case 'show':
      if (!book) throw new Error('show 需要 book 参数')
      if (!chapter) throw new Error('show 需要 chapter 参数（章节号或标题片段）')
      return ['show', book, String(chapter), '--head', String(head ?? 8000)]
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
async function listBooks(library) {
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
      books.push({
        id: entry.name,
        title: meta.book ?? entry.name,
        chars: meta.chars ?? 0,
        chapters: meta.chapters ?? (meta.toc?.length ?? 0),
        done: done.size,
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
  return {
    id,
    title: meta.book ?? id,
    chars: meta.chars ?? 0,
    chapters: meta.chapters ?? 0,
    toc: (meta.toc ?? []).map(chapter => ({ ...chapter, done: done.has(chapter.no) })),
  }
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
  const file = path.join(bookDir(library, id), 'chapters', path.basename(String(chapter.file)))
  const text = await readFile(file, 'utf8')
  return { no: chapter.no, title: chapter.title, chars: chapter.chars, text }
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
function readBody(req, limit) {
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
      const error = new Error('文件超过 50 MB')
      error.code = 'TOO_LARGE'
      reject(error)
    })
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('上传中断')))
  })
}

/** 回复一个 JSON 响应（Node http handler 用）。 */
function sendNodeJson(res, status, value) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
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
 * 按 00_meta.json 的 source 找到刚入库的书（避免从输出里猜目录名）。
 * @param {string} library
 * @param {string} source
 * @returns {Promise<string | undefined>}
 */
async function bookIdBySource(library, source) {
  const normalize = (value) => {
    const resolved = path.resolve(value).replace(/\\/g, '/')
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const wanted = normalize(source)
  let entries
  try {
    entries = await readdir(library, { withFileTypes: true })
  } catch {
    return undefined
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const dir = path.join(library, entry.name)
      const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
      if (meta.source && normalize(String(meta.source)) === wanted) return entry.name
    } catch {
      // 不是 readkit 书目录，跳过
    }
  }
  return undefined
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
        output = await callPython(config, ['ingest', file, '--out', config.library], undefined, IMPORT_TIMEOUT)
      } catch (error) {
        if (error && typeof error === 'object') error.code = 'INGEST_FAILED'
        throw error
      }
      let id = await bookIdBySource(config.library, file)
      if (!id) {
        const match = /^\s*输出\s+(.+?)\s*$/m.exec(output)
        if (match) id = path.basename(match[1].trim())
      }
      let book = null
      if (id) {
        try {
          const meta = JSON.parse(await readFile(path.join(config.library, id, '00_meta.json'), 'utf8'))
          const warnings = []
          if (meta.extract?.scanned) warnings.push('SCANNED_PDF')
          if ((meta.chars ?? 0) < 500) warnings.push('LOW_TEXT')
          book = {
            id,
            title: meta.book ?? id,
            chars: meta.chars ?? 0,
            chapters: meta.chapters ?? (meta.toc?.length ?? 0),
            warnings,
          }
        } catch {
          book = null
        }
      }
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
  const root = config.root ?? DEFAULT_READKIT_ROOT
  const resolved = {
    root,
    python: config.python ?? 'python',
    library: config.library ?? path.join(root, 'library'),
  }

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
      const text = await callPython(resolved, toArgv(args), exec?.signal)
      return { text }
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
          return json({ books: await listBooks(resolved.library), library: resolved.library })
        }
        if (tail === 'book') {
          return json(await readBook(resolved.library, params.get('id') ?? ''))
        }
        if (tail === 'chapter') {
          const chapter = await readChapter(resolved.library, params.get('id') ?? '', Number(params.get('no')))
          if (!chapter) return json({ error: 'chapter not found' }, 404)
          return json(chapter)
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
}
