// Generated from src/editions.ts by npm run build
import { createHash } from 'node:crypto'
import { createReadStream, type Dirent } from 'node:fs'
import { readFile, readdir, stat, lstat, realpath, mkdir, rmdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { directory, editionWrite, publishedBytes, publishFiles, recoverPublication, regular } from './publication.js'
import { chars } from './text-parser.js'
import { missing, isRecord as object, writeJsonAtomic } from './storage.js'
import { detectLanguage, parseMarkdownParts, sha256Hex } from './library-index.js'
import type { TocEntry } from './contracts.js'

type Chapter = Pick<TocEntry, 'no' | 'title' | 'file'>
async function chapterIndex(book: string, signal?: AbortSignal): Promise<Chapter[]> {
  const meta = await json(path.join(book, '00_meta.json'), signal)
  if (!object(meta) || !Array.isArray(meta.toc)) throw new Error('无效目录')
  return meta.toc.map((item: unknown) => {
    if (!object(item) || typeof item.no !== 'number' || !Number.isSafeInteger(item.no)
        || typeof item.title !== 'string' || typeof item.file !== 'string') throw new Error('无效章节')
    return { no: item.no, title: item.title, file: item.file }
  })
}

const json = async (file: string, signal?: AbortSignal): Promise<unknown> =>
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file, { signal })))

async function digest(file: string, signal?: AbortSignal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

async function stale(file: string, expected: unknown, signal?: AbortSignal) {
  if (typeof expected !== 'string') return true
  try {
    return await digest(file, signal) !== expected
  } catch {
    signal?.throwIfAborted()
    return true
  }
}

async function manifest(file: string, signal?: AbortSignal, strict = true) {
  signal?.throwIfAborted()
  let data: unknown
  try {
    const bytes = await regular(file)
    data = bytes ? JSON.parse(decode(bytes)) : { chapters: {} }
  } catch (error) {
    if (strict) throw error
  }
  if (!object(data) || !object(data.chapters)) {
    if (strict) throw new Error('译文 manifest 格式错误')
    return { targetLang: 'zh', chapters: {} as Record<string, unknown> }
  }
  return { ...data, targetLang: 'zh', chapters: data.chapters }
}

async function translations(book: string, toc: Chapter[], signal?: AbortSignal) {
  const data = await manifest(path.join(book, 'translations', 'zh', '00_translation.json'), signal)
  const titles = new Map(toc.map(c => [c.no, c.title]))
  const chapters = []
  for (const [key, record] of Object.entries(data.chapters)) {
    signal?.throwIfAborted()
    if (!object(record)) continue
    const no = Number(record.no ?? key)
    if (!Number.isSafeInteger(no)) continue
    const name = String(record.file || '')
    chapters.push({
      chapter: no, title: titles.get(no) ?? record.title ?? '', titleZh: record.titleZh ?? '',
      status: record.status ?? 'draft', blocks: record.blocks ?? 0,
      stale: !name || await stale(path.join(book, 'chapters', path.basename(name)), record.sourceHash, signal),
      file: name,
    })
  }
  return { targetLang: 'zh', chapters: chapters.sort((a, b) => a.chapter - b.chapter) }
}

async function illustrations(book: string, signal?: AbortSignal) {
  const root = path.join(book, 'illustrated')
  const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
    if (missing(error)) return []
    throw error
  })
  const editions: Record<string, unknown>[] = []
  for (const entry of entries) {
    signal?.throwIfAborted()
    if (!entry.isDirectory()) continue
    try {
      const data = await json(path.join(root, entry.name, 'meta.json'), signal)
      if (object(data)) editions.push(data)
    } catch {
      signal?.throwIfAborted() // Like the CLI, skip unreadable individual editions.
    }
  }
  const chapter = (item: Record<string, unknown>) => Math.trunc(Number(item.chapterNo)) || 0
  return { editions: editions.sort((a, b) => chapter(a) - chapter(b) || editionVersion(a.edition) - editionVersion(b.edition)) }
}

export function resolveInsideBook(dir: string, relative: unknown) {
  const resolved = path.resolve(dir, String(relative ?? '').replace(/\\/g, '/'))
  const rel = path.relative(dir, resolved)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return resolved
}

// Serve only ready editions and respect the pending publication journal.
export async function illustratedHtml(dir: string, edition: string) {
  if (!/^[0-9]{2,}-v[0-9]+$/.test(edition)) throw new Error('invalid edition')
  function notFound(message: string): never {
    throw Object.assign(new Error(message), { status: 404 })
  }
  await stat(path.join(dir, '00_meta.json')).catch(() => notFound('book not found'))
  const folder = path.join(dir, 'illustrated', edition)
  const meta = await readFile(path.join(folder, 'meta.json'), 'utf8')
    .then(text => JSON.parse(text) as unknown).catch(() => notFound('edition not found'))
  if (!object(meta) || meta.status !== 'ready') notFound('edition not ready')
  return publishedBytes(path.join(folder, 'index.html')).catch(() => notFound('edition html not found'))
}

const editionVersion = (value: unknown) => Number(/-v(\d+)$/.exec(String(value))?.[1] ?? 0)

// Panel rows include only ready editions with HTML, plus source freshness.
export async function listIllustratedEditions(dir: string, id: string) {
  const bookMeta = await json(path.join(dir, '00_meta.json'))
  const chapterFiles = new Map<number, string>()
  for (const chapter of object(bookMeta) && Array.isArray(bookMeta.toc) ? bookMeta.toc : []) {
    if (!object(chapter)) continue
    chapterFiles.set(Number(chapter.no), path.basename(String(chapter.file ?? '')))
  }
  const chapterHashCache = new Map<number, string | null>()
  const chapterHash = async (no: unknown) => {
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
  let entries: Dirent[]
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
      const meta = await json(path.join(editionDir, 'meta.json'))
      if (!object(meta) || meta.status !== 'ready') continue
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
          sourceStale = sha256Hex(await publishedBytes(sourcePath)) !== meta.sourceHash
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
const resolveBook = (root: string, input: string) =>
  /^~[\\/]/.test(input) ? path.join(homedir(), input.slice(2)) : path.resolve(root, input)

// Agent lists include drafts, unlike the panel's ready-only illustration route.
async function listEditions(root: string, kind: 'translate' | 'illustrate', input: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const book = resolveBook(root, input)
  const toc = await chapterIndex(book, signal)
  const result = kind === 'translate' ? await translations(book, toc, signal) : await illustrations(book, signal)
  signal?.throwIfAborted()
  return JSON.stringify(result)
}

type ArtOptions = { mode?: string, title?: string, style?: string }

async function initIllustration(root: string, book: string, chapter: Chapter, source: string,
    chapterHash: string, options: ArtOptions, signal?: AbortSignal) {
  const { no, title: chapterTitle } = chapter
  const mode = options.mode || 'story'
  if (mode !== 'story' && mode !== 'explainer') throw new Error('mode 只接受 story 或 explainer')
  const title = options.title ? String(options.title) : chapterTitle
  const style = options.style ? String(options.style) : 'deco-silhouette'
  const zh = path.join(book, 'translations', 'zh')
  // The CLI accepts a Chinese original when translation metadata is unreadable.
  const data = await manifest(path.join(zh, '00_translation.json'), signal, false)
  const entry = data.chapters[no]
  let sourceFile = 'chapters/' + path.basename(chapter.file)
  let sourceHash = chapterHash
  let textSource = 'original'
  if (object(entry) && entry.status === 'ready') {
    const name = path.basename(String(entry.file || chapter.file))
    const candidate = path.join(zh, name)
    const info = await lstat(candidate).catch((error: unknown) => {
      if (!missing(error)) throw error
    })
    if (info?.isFile()) {
      sourceFile = 'translations/zh/' + name
      sourceHash = await digest(candidate, signal)
      textSource = 'translation'
    }
  }
  if (textSource === 'original' && detectLanguage(source) !== 'zh') {
    throw new Error('第 ' + no + ' 章没有就绪的中文译文，且原文不是中文；请先翻译并发布')
  }
  const folder = path.join(book, 'illustrated')
  signal?.throwIfAborted()
  await mkdir(folder, { recursive: true })
  if (!(await lstat(folder)).isDirectory()) throw new Error('无效插图目录')
  const prefix = String(no).padStart(2, '0') + '-v'
  let version = 1
  for (const item of await readdir(folder, { withFileTypes: true })) {
    if (!item.isDirectory() || !item.name.startsWith(prefix)) continue
    const suffix = item.name.slice(prefix.length)
    if (/^\d+$/.test(suffix)) version = Math.max(version, Number(suffix) + 1)
  }
  if (!Number.isSafeInteger(version)) throw new Error('无效插图版本')
  const edition = prefix + version
  const editionDir = path.join(folder, edition)
  const stamp = new Date().toISOString()
  const common = { edition, chapterTitle, title, mode, style, textLang: 'zh', textSource,
    sourceHash, chapterHash, status: 'draft' }
  signal?.throwIfAborted()
  // Reserve exclusively. Never touch an edition another writer created.
  await mkdir(editionDir)
  try {
    await writeJsonAtomic(path.join(editionDir, 'meta.json'), { ...common, chapterNo: no, sourceFile,
      figures: 0, htmlBytes: 0, createdAt: stamp, updatedAt: stamp })
  } catch (error) {
    await rmdir(editionDir).catch(() => {})
    throw error
  }
  return JSON.stringify({ ...common, ok: true, book: path.basename(book), chapter: no, editionDir,
    sourceFile: path.join(book, sourceFile), templateDir: path.join(root, 'illustrate', 'templates') })
}

async function initEdition(root: string, input: string, key: string, art: ArtOptions | null,
    signal?: AbortSignal) {
  signal?.throwIfAborted()
  const book = await realpath(resolveBook(root, input))
  return editionWrite(book, async () => {
    const { chapter, no, title, file, sourceFile, source, sourceHash } = await sourceChapter(book, key, signal)
    const dir = await translationsDir(book, !art)
    if (art) return initIllustration(root, book, chapter, source, sourceHash, art, signal)
    const blocks = parseMarkdownParts(source).blocks.length
    const targetFile = path.join(dir, file)
    const current = await regular(targetFile)
    const targetVersion = current ? sha256Hex(current) : 'missing'
    const glossary = path.join(dir, '_glossary.md')
    const terms = await regular(glossary)
    let glossaryText = ''
    if (terms) {
      try { glossaryText = decode(terms).replace(/\r\n?/g, '\n') } catch { /* optional legacy glossary */ }
    }
    const name = path.join(dir, '00_translation.json')
    const data = await manifest(name, signal)
    const entry = data.chapters[no]
    const old = object(entry) ? entry : null
    const existing = old && { status: old.status ?? 'draft', titleZh: old.titleZh ?? '',
      blocks: old.blocks ?? 0, translatedAt: old.translatedAt ?? '' }
    signal?.throwIfAborted()
    if (old?.status !== 'ready') {
      data.chapters[no] = { ...old, no, file, title, titleZh: old?.titleZh ?? '', sourceHash,
        translationHash: old?.translationHash ?? '', blocks, status: 'draft',
        createdAt: old?.createdAt || new Date().toISOString(), translatedAt: old?.translatedAt ?? '' }
      await writeJsonAtomic(name, data)
    }
    return JSON.stringify({ ok: true, book: path.basename(book), chapter: no, title, sourceFile,
      sourceBlocks: blocks, sourceChars: chars(source), sourceHash, targetLang: 'zh', targetVersion,
      targetFile, manifest: name, glossary, glossaryText, existing })
  })
}

type Kind = 'translate' | 'illustrate'
type Config = { root: string }
type Request = ArtOptions & {
  action: 'init' | 'publish' | 'list'
  book: string
  chapter?: string | number
  edition?: string
  file?: string
  figures?: number
  glossaryFile?: string
}

type Publication =
  | { kind: 'translate', chapter: string | number, content: Buffer, glossary?: Buffer,
      guard?: { sourceHash: string, targetVersion: string } }
  | { kind: 'illustrate', edition: string, content: Buffer, title?: string, figures?: number, draftHash?: string }

function validateHtml(html: string) {
  if (!/<html/i.test(html)) throw new Error('HTML 缺少 <html> 根标签')
  if (/<script|javascript:|<iframe|<object|<embed|@import\b/i.test(html)) throw new Error('HTML 禁止包含活动内容')
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gis)) {
    if (/^(?:https?:)?\/\//i.test((m[1] ?? m[2] ?? m[3]).trim())) throw new Error('HTML 禁止外链资源')
  }
  if (/url\(\s*['"]?\s*(?:https?:)?\/\//i.test(html)) throw new Error('HTML 禁止外链资源')
}

const decode = (b: Buffer) => new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(b)
async function sourceChapter(book: string, key: string, signal?: AbortSignal) {
  const toc = await chapterIndex(book, signal)
  const chapter = (/^\d+$/.test(key) ? toc.find(c => c.no === Number(key)) : undefined)
    ?? toc.find(c => c.title.includes(key))
  if (!chapter) throw new Error('找不到章节：' + key)
  const { no, title } = chapter
  const file = path.basename(chapter.file)
  if (!file || /[\\/:]/.test(file) ||
      file === '.' || file === '..') throw new Error('无效章节')
  const sourceFile = path.join(await directory(book, ['chapters']), file)
  const bytes = await regular(sourceFile)
  if (!bytes) throw new Error('章节文件不存在')
  return { chapter, no, title, file, sourceFile, source: decode(bytes), sourceHash: sha256Hex(bytes) }
}

async function translationsDir(book: string, create: boolean) {
  const dir = await directory(book, ['translations', 'zh'], create)
  await recoverPublication(dir, '00_translation.json')
  return dir
}

export async function publishEdition(input: string, request: Publication, signal?: AbortSignal) {
  const book = await realpath(input)
  const { content } = request
  if (request.kind === 'illustrate' && content.length > 8 * 1024 * 1024) throw new Error('HTML 文件超过 8 MiB 上限')
  const text = decode(content)
  return editionWrite(book, async () => {
    signal?.throwIfAborted()
    const stamp = new Date().toISOString()
    if (request.kind === 'translate') {
      const { chapter, glossary, guard } = request
      const { no, title, file, sourceFile, source, sourceHash } = await sourceChapter(book, String(chapter), signal)
      const { title: titleZh, blocks } = parseMarkdownParts(text)
      if (!titleZh) throw new Error('译文缺少标题')
      if (blocks.length !== parseMarkdownParts(source).blocks.length) throw new Error('段落未对齐')
      if (file.toLowerCase() === '_glossary.md') throw new Error('无效译文路径')
      if (glossary) decode(glossary)
      const dir = await translationsDir(book, true)
      const name = '00_translation.json'
      const targetFile = path.join(dir, file)
      const manifestFile = path.join(dir, name)
      const prior = await regular(manifestFile)
      const data = await manifest(manifestFile, signal)
      const old = data.chapters[no]
      const translationHash = sha256Hex(content)
      const result = { title, titleZh, blocks: blocks.length, sourceHash, translationHash }
      data.chapters[no] = { no, file, ...result, status: 'ready',
        createdAt: object(old) && old.createdAt || stamp, translatedAt: stamp }
      const bodies = new Map([[file, content]])
      if (glossary) bodies.set('_glossary.md', glossary)
      await publishFiles(dir, name, prior, data, bodies, async () => {
        if ((guard && sourceHash !== guard.sourceHash) || await digest(sourceFile) !== sourceHash) {
          throw new Error('翻译期间原文已变化，请刷新后重试')
        }
        if (guard) {
          const current = await regular(targetFile)
          if ((current ? sha256Hex(current) : 'missing') !== guard.targetVersion) {
            throw new Error('翻译期间译文已变化，请刷新后重试')
          }
        }
        signal?.throwIfAborted()
      })
      return { ok: true, chapter: no, ...result, targetFile, manifest: manifestFile }
    }
    const { edition, draftHash } = request
    if (!/^\d{2,}-v\d+$/.test(edition)) throw new Error('非法版本号')
    validateHtml(text)
    const figures = request.figures ?? (text.match(/<figure/gi) ?? []).length
    if (!Number.isSafeInteger(figures) || figures < 0) throw new Error('无效插图数')
    const dir = await directory(book, ['illustrated', edition])
    const name = 'meta.json'
    await recoverPublication(dir, name)
    const meta = path.join(dir, name)
    const prior = await regular(meta)
    const data: unknown = prior && JSON.parse(decode(prior))
    if (!object(data) || !Number.isSafeInteger(data.chapterNo) || typeof data.sourceFile !== 'string' ||
        (data.edition && data.edition !== edition) ||
        (draftHash && (data.status !== 'draft' || data.sourceHash !== draftHash))) throw new Error('插图本版本已变化')
    const chapter = await sourceChapter(book, String(data.chapterNo), signal)
    if (chapter.no !== data.chapterNo) throw new Error('插图本章节已变化')
    const relative = data.sourceFile.replaceAll('\\', '/')
    if (!/^(?:chapters|translations\/zh)\/[^\\/:]+$/.test(relative)) throw new Error('版本源文本路径无效')
    if (relative.startsWith('translations/')) await translationsDir(book, false)
    const source = resolveInsideBook(book, relative)
    const bytes = source && await regular(source)
    if (!source || !bytes) throw new Error('版本源文本不存在')
    const sourceHash = sha256Hex(bytes), chapterHash = chapter.sourceHash
    const summary = { status: 'ready', figures, htmlBytes: content.length,
      title: request.title || (typeof data.title === 'string' ? data.title : '') }
    await publishFiles(dir, name, prior, { ...data, ...summary, updatedAt: stamp, chapterHash, sourceHash },
      new Map([['index.html', content]]), async () => {
        if ((data.chapterHash && chapterHash !== data.chapterHash) || (data.sourceHash && sourceHash !== data.sourceHash)
            || await digest(chapter.sourceFile) !== chapterHash || await digest(source) !== sourceHash) {
          throw new Error('插图生成期间原文或译文已变化，请重新生成')
        }
        signal?.throwIfAborted()
      })
    return { ok: true, book: path.basename(book), edition, ...summary, meta }
  })
}

export async function runEdition(config: Config, kind: Kind, args: Request, signal?: AbortSignal) {
  const { action, book, chapter, edition, file, title, figures, glossaryFile } = args
  const tool = 'readkit_' + kind
  if (!book) throw new Error(tool + ' 需要 book 参数（书目录绝对路径）')
  if (action === 'list') return listEditions(config.root, kind, String(book), signal)
  const art = kind === 'illustrate'
  if (action === 'init') {
    if (!chapter) throw new Error(tool + ' init 需要 chapter 参数（章节号或标题片段）')
    return initEdition(config.root, String(book), String(chapter), art ? args : null, signal)
  }
  if (action !== 'publish') throw new Error('未知版本操作')
  if (!file || (art ? !edition : !chapter)) throw new Error(tool + ' publish 参数不完整')
  const read = (file: string) => readFile(resolveBook(config.root, file), { signal })
  const content = await read(file)
  const result = await publishEdition(resolveBook(config.root, book), art
    ? { kind: 'illustrate', content, edition: String(edition), title, figures }
    : { kind: 'translate', content, chapter: String(chapter), glossary: glossaryFile ? await read(glossaryFile) : undefined }, signal)
  return JSON.stringify(result)
}
