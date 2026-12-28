// Generated from src/library-index.ts by npm run build
import { readFile, readdir, stat } from 'node:fs/promises'
import { readFile as readBytes, type Dirent } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { readingKeys, type Progress } from './reading.js'
import type { BookMeta, TocEntry } from './contracts.js'

type Cached<T> = { stamp: string, value: T, bytes: number }

// Only completed entries count toward retained memory. A miss never serves a stale value.
export class LimitedIndex<T> {
  private entries = new Map<string, Cached<T>>()
  private bytes = 0
  constructor(private count: number, private budget: number) {}

  drop(key: string) {
    const old = this.entries.get(key)
    if (old) this.bytes -= old.bytes
    this.entries.delete(key)
  }

  get(key: string, stamp: string) {
    const old = this.entries.get(key)
    if (!old) return
    if (old.stamp !== stamp) { this.drop(key); return }
    this.entries.delete(key)
    this.entries.set(key, old)
    return old.value
  }

  put(key: string, stamp: string, value: T, payload: number) {
    this.drop(key)
    const bytes = payload + 2 * (key.length + stamp.length) + 128
    if (bytes > this.budget) return
    this.entries.set(key, { stamp, value, bytes })
    this.bytes += bytes
    while (this.entries.size > this.count || this.bytes > this.budget) {
      this.drop(this.entries.keys().next().value!)
    }
  }
}

// Linux can assign identical nanosecond timestamps to same-size rewrites
// within a kernel tick. Don't reuse a sample taken in that window, even
// on a later lookup after the clock advances. Allow for a 100 Hz clock.
let recentSample = 0
async function stamp(file: string, chapter = false) {
  const before = chapter ? Date.now() : 0
  const info = await stat(file, { bigint: true })
  if (!info.isFile()) throw new Error('Expected a regular file')
  const version = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
  return chapter && Number(info.ctimeMs) >= before - 16 ? version + ':' + ++recentSample : version
}

type Identity = { readingKey: string, edition: string }
type Summary = Identity & { title: string, chars: number, chapters: number, numbers: number[] }
// Share the existing 1 MiB metadata budget with a small TOC cache. Store
// only the scalar fields used by chapter reads, bookmarks and searches.
const summaries = new LimitedIndex<Summary>(1024, 896 * 1024)
const directories = new LimitedIndex<TocEntry[]>(64, 128 * 1024)
const drafts = new LimitedIndex<boolean>(2048, 512 * 1024)

export async function shelfSummary(dir: string, identify: (dir: string, m: BookMeta) => Identity) {
  const file = path.join(dir, '00_meta.json')
  const version = await stamp(file)
  const known = summaries.get(dir, version)
  if (known) return known
  const meta: BookMeta = JSON.parse(await readFile(file, 'utf8'))
  const numbers = (meta.toc ?? []).map(c => c.no)
  const summary = { ...identify(dir, meta), title: String(meta.book ?? path.basename(dir)),
    chars: meta.chars ?? 0, chapters: meta.chapters ?? numbers.length, numbers }
  summaries.put(dir, version, summary, numbers.length * 8 + summary.title.length * 2 + 384)
  return summary
}

async function written(file: string) {
  const version = await stamp(file)
  const known = drafts.get(file, version)
  if (known !== undefined) return known
  const text = (await readFile(file, 'utf8')).replace(/\r\n?/g, '\n')
  const marker = '## 3 分钟版'
  const start = text.indexOf(marker)
  const body = text.slice(start < 0 ? 0 : start + marker.length).split('## 类比', 1)[0].trim()
  const result = Array.from(body.slice(0, 102)).length > 50
  drafts.put(file, version, result, 8)
  return result
}

export async function readDone(dir: string) {
  const done = new Set<number>()
  const notes = path.join(dir, 'notes')
  const files = await readdir(notes).catch(() => [])
  for (const file of files) {
    const match = /^(\d+)/.exec(file)
    if (!match || !file.endsWith('.md')) continue
    const no = Number(match[1])
    if (!file.includes('_讲稿_') || await written(path.join(notes, file)).catch(() => false)) done.add(no)
  }
  return done
}

export function bookDir(library: string, id: unknown) {
  if (typeof id !== 'string' || id.length === 0 || id !== path.basename(id) || id.includes('..')) {
    throw new Error('invalid book id')
  }
  return path.join(library, id)
}

type ShelfRow = {
  id: string, readingKey: string, reading: Progress | null, title: string,
  chars: number, chapters: number, done: number
}

// A single shared cursor keeps the metadata scan bounded even for large shelves.
export async function listBooks(library: string, records: Record<string, Progress> | null) {
  let entries: Dirent[]
  try {
    entries = await readdir(library, { withFileTypes: true })
  } catch {
    return []
  }
  const books: ShelfRow[] = []
  let cursor = 0
  async function scan() {
    while (cursor < entries.length) {
      const entry = entries[cursor++]
      if (!entry.isDirectory() || entry.name === '.readkit') continue
      const dir = path.join(library, entry.name)
      try {
        const { readingKey, edition, title, chars, chapters, numbers } = await shelfSummary(dir, readingKeys)
        const done = await readDone(dir)
        books.push({ readingKey, reading: records?.[edition] ?? null, id: entry.name,
          title, chars, chapters, done: numbers.filter(no => done.has(no)).length })
      } catch {
        // A damaged or removed book must not hide the rest of the shelf.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, entries.length) }, scan))
  return books.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh') || a.id.localeCompare(b.id))
}

export async function readBook(library: string, id: string) {
  const dir = bookDir(library, id)
  const meta: BookMeta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
  const done = await readDone(dir)
  return {
    id,
    title: meta.book ?? id,
    chars: meta.chars ?? 0,
    chapters: meta.chapters ?? 0,
    toc: (meta.toc ?? []).map(chapter => ({ ...chapter, done: done.has(chapter.no) })),
  }
}

// Use the callback path for hot reads: one promise per file, no per-chunk
// promise chain. Keep the original bytes for source hashes.
export function readBuffer(file: string) {
  return new Promise<Buffer>((resolve, reject: (reason: unknown) => void) => {
    readBytes(file, (error, bytes) => error ? reject(error) : resolve(bytes))
  })
}

export function detectLanguage(value: string): 'zh' | 'other' {
  if (value.length >= 1024 && !/[\u4e00-\u9fff]/.test(value)) return 'other'
  const majority = Math.max(20, Math.ceil(value.length / 2))
  let cjk = 0, latin = 0, kana = 0
  for (let i = 0; i < value.length; i++) {
    const n = value.charCodeAt(i)
    if (n >= 0x4e00 && n <= 0x9fff) {
      // Latin can no longer outnumber Han. Only a later kana veto can change the result.
      if (++cjk === majority && !/[\u3040-\u30ff]/.test(value.slice(i + 1))) return 'zh'
    } else if ((n >= 65 && n <= 90) || (n >= 97 && n <= 122)) latin++
    else if (n >= 0x3040 && n <= 0x30ff && ++kana >= 10) return 'other'
  }
  return cjk >= 20 && cjk >= latin ? 'zh' : 'other'
}

type Payload = { stamp: string, text: string, lineStarts: number[] }
const SEARCH_BYTES = 8 * 1024 * 1024
type SearchEntry = Pick<TocEntry, 'no' | 'title' | 'file'>
type IndexedBook = { toc: SearchEntry[], data: Map<string, Payload> }
const books = new LimitedIndex<IndexedBook>(3, SEARCH_BYTES)
let removalVersion = 0
const pending = new Map<string, Promise<Payload>>()

export function forgetBook(dir: string) {
  removalVersion++
  directories.drop(dir)
  summaries.drop(dir)
  books.drop(dir)
}

async function readToc(dir: string, version: string): Promise<TocEntry[]> {
  const cached = directories.get(dir, version)
  if (cached !== undefined) return cached
  const generation = removalVersion
  const bytes = await readBuffer(path.join(dir, '00_meta.json'))
  const raw: BookMeta = JSON.parse(bytes.toString('utf8'))
  const toc = (raw.toc ?? []).map(({ no, title, file, chars, pages }) => ({ no, title, file, chars, pages }))
  if (generation === removalVersion && bytes.length <= 64 * 1024) {
    let cost = 64
    for (const c of toc) {
      if (!Number.isInteger(c.no) || typeof c.file !== 'string' || typeof c.title !== 'string'
        || (c.chars != null && typeof c.chars !== 'number') || (c.pages != null && typeof c.pages !== 'string')) return toc
      cost += 160 + 2 * (c.file.length + c.title.length + (c.pages?.length ?? 0))
    }
    directories.put(dir, version, toc, cost)
  }
  return toc
}

export async function chapterEntry(dir: string, no: number) {
  const version = await stamp(path.join(dir, '00_meta.json'))
  const row = (await readToc(dir, version)).find(item => item.no === Number(no))
  return row && { ...row }
}

async function load(file: string, old?: Payload) {
  const version = await stamp(file, true)
  if (old?.stamp === version) return old
  const key = file + '\0' + version
  const active = pending.get(key)
  if (active) return active
  const task = readBuffer(file).then(bytes => {
    const text = bytes.toString('utf8')
    if (old?.text === text) return { stamp: version, text, lineStarts: old.lineStarts }
    const lineStarts = [0]
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lineStarts.push(at + 1)
    return { stamp: version, text, lineStarts }
  })
  pending.set(key, task)
  try { return await task } finally { pending.delete(key) }
}

// Stream batches in TOC order. Stop collecting as soon as a book exceeds the budget.
export async function* searchBatches(dir: string) {
  const file = path.join(dir, '00_meta.json')
  const version = await stamp(file)
  const generation = removalVersion
  const old = books.get(dir, version)
  const toc: SearchEntry[] = old?.toc ?? (await readToc(dir, version))
    .map(({ no, title, file }) => ({ no, title, file }))
  const next = new Map<string, Payload>()
  let bytes = toc.reduce((n, c) => n + 96 + 2 * (String(c.file).length + (c.title?.length ?? 0)), 0)
  async function chapter(c: SearchEntry) {
    const name = path.basename(String(c.file))
    const data = await load(path.join(dir, 'chapters', name), old?.data.get(name)).catch(() => null)
    if (!data) return null
    bytes += 2 * (name.length + data.text.length + data.stamp.length) + data.lineStarts.length * 8 + 192
    if (bytes <= SEARCH_BYTES) next.set(name, data)
    else next.clear()
    return { no: c.no, title: c.title, text: data.text, lineStarts: data.lineStarts }
  }
  for (let i = 0; i < toc.length; i += 8) {
    yield await Promise.all(toc.slice(i, i + 8).map(chapter))
  }
  if (generation === removalVersion) books.put(dir, version, { toc, data: next }, bytes)
}

export function parseMarkdownParts(raw: unknown) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { title: null, blocks: [] }
  const end = text.indexOf('\n')
  const first = end < 0 ? text : text.slice(0, end)
  const match = /^#\s+(.*)$/.exec(first.trim())
  const title = match ? match[1].trim() : null
  const body = match ? (end < 0 ? '' : text.slice(end + 1)) : text
  const blocks = body.split(/\n\s*\n/).map(block => block.trim()).filter(block => block.length > 0)
  return { title, blocks }
}

function lineNumberAt(starts: number[], offset: number) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= offset) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

export async function searchBook(dir: string, query: string, limit: number) {
  if (!query) return { query: '', total: 0, truncated: false, results: [] }
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escaped, 'gi')
  // CJK ideographs have no case variants. Count non-overlapping hits
  // directly once snippets are full, keeping RegExp semantics elsewhere.
  const ideographs = /^[\u4e00-\u9fff]+$/.test(query)
  const results = []
  let total = 0
  for await (const chapters of searchBatches(dir)) {
    for (const chapter of chapters) {
      if (!chapter) continue
      const { text, lineStarts } = chapter
      pattern.lastIndex = 0
      let match
      while (results.length < limit && (match = pattern.exec(text)) !== null) {
        total += 1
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
      // Count later matches without allocating a result array per occurrence.
      if (results.length < limit) continue
      if (ideographs) {
        let at = pattern.lastIndex
        // Switch only for dense single-character text. Sparse searches
        // benefit from the engine's native substring scan.
        const start = at
        let seen = 0
        while ((at = text.indexOf(query, at)) !== -1) {
          if (query.length === 1 && ++seen === 32 && at - start < 256) {
            const code = query.charCodeAt(0)
            for (; at < text.length; at++) total += Number(text.charCodeAt(at) === code)
            break
          }
          total++
          at += query.length
        }
      } else {
        while (pattern.test(text)) total++
      }
    }
  }
  return { query, total, truncated: total > results.length, results }
}

const TRANSLATION_LANG = 'zh'

export function sha256Hex(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readChapterAt(dir: string, no: number) {
  const manifest = readBuffer(path.join(dir, 'translations', TRANSLATION_LANG, '00_translation.json')).catch(() => null)
  const chapter = await chapterEntry(dir, no)
  if (!chapter) return undefined
  const file = path.join(dir, 'chapters', path.basename(String(chapter.file)))
  const bytes = await readBuffer(file)
  const text = bytes.toString('utf8')
  const sourceHash = sha256Hex(bytes)
  const { blocks } = parseMarkdownParts(text)
  const translation = await readChapterTranslation(dir, chapter, blocks, sourceHash, await manifest)
  return {
    no: chapter.no,
    title: chapter.title,
    chars: chapter.chars,
    text,
    sourceHash,
    language: detectLanguage(text),
    blocks,
    translation,
  }
}

async function readChapterTranslation(dir: string, chapter: TocEntry, sourceBlocks: string[], sourceHash: string, rawManifest: Buffer | null) {
  try {
    if (!rawManifest) return null
    const manifest = JSON.parse(rawManifest.toString('utf8')) as {
      chapters?: Record<string, Record<string, unknown>>
    }
    const record = manifest?.chapters?.[String(chapter.no)]
    if (!record || typeof record !== 'object' || record.status !== 'ready') return null
    const fileName = path.basename(String(record.file ?? chapter.file ?? ''))
    if (!fileName) return null
    const { publishedBytes } = await import('./publication.js')
    const bytes = await publishedBytes(path.join(dir, 'translations', TRANSLATION_LANG, fileName))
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
