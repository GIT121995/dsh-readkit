// Generated from src/text-import.ts by npm run build
import type { NativeBook, TocEntry, ImportJob } from './contracts.js'
// Native imports share the same book layout and publication boundary as the CLI.
import { lstat, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { EOL } from 'node:os'
import path from 'node:path'
import { missing, isRecord, withFileLock } from './storage.js'
import { Worker } from 'node:worker_threads'
import { chars, number, parseText, roundEven, safeName } from './text-parser.js'

const nativeLines = (text: string) => EOL === '\n' ? text : text.replaceAll('\n', EOL)

const structured = (file: string) => /\.(?:epub|docx|x?html?)$/i.test(file)

export async function stageText(file: string, pending: string, signal?: AbortSignal): Promise<NativeBook> {
  const bytes = await readFile(file, { signal })
  const ext = path.extname(file).toLowerCase()
  const parsed = structured(file)
    ? (await import('./documents.js')).extractDocument(bytes, ext)
    : parseText(bytes)
  const { length, chapters } = parsed
  const extract = 'extract' in parsed ? parsed.extract : { extractor: parsed.extractor }
  const toc: TocEntry[] = []
  const dir = path.join(pending, 'chapters')
  await mkdir(dir, { recursive: true })
  for (const { title, body } of chapters) {
    signal?.throwIfAborted()
    const no = toc.length + 1
    const name = String(no).padStart(2, '0') + '_' + safeName(title) + '.md'
    await writeFile(path.join(dir, name), nativeLines('# ' + title + '\n\n' + body + '\n'), { signal })
    toc.push({ no, title, file: name, chars: chars(body) })
  }
  const book = safeName(path.parse(file).name).replace(/\.{2,}/g, '_').replace(/^[. ]+|[. ]+$/g, '') || 'untitled'
  return { source: file, book, format: ext.slice(1), extract,
    chars: length, chapters: toc.length, avg_chars: roundEven(length / toc.length),
    warnings: length < 500 ? ['提取到的文字极少，检查是否加密 / 图片版 / 提取失败'] : [], toc }
}

// The worker creates the chapter files. Check the message before choosing
// a destination directory or writing metadata in the parent.
function validWorkerResult(value: unknown, file: string): value is NativeBook {
  if (!isRecord(value) || value.source !== file || typeof value.book !== 'string' ||
      !value.book || value.book === '.' || value.book.includes('..') || path.basename(value.book) !== value.book ||
      typeof value.format !== 'string' || !isRecord(value.extract) ||
      !Number.isSafeInteger(value.chars) || !Number.isSafeInteger(value.avg_chars) ||
      !Array.isArray(value.warnings) || !value.warnings.every((w: unknown) => typeof w === 'string') ||
      !Array.isArray(value.toc) || value.chapters !== value.toc.length || value.keptBoth !== undefined) return false
  const { extractor, spine_items, kept, headings } = value.extract
  if (!(extractor === 'html-text' || extractor === 'text/utf-8-sig' ||
        extractor === 'text/gb18030' || extractor === 'text/big5' ||
        (extractor === 'docx-xml' && Number.isSafeInteger(headings)) ||
        (extractor === 'epub-spine' && Number.isSafeInteger(spine_items) && Number.isSafeInteger(kept)))) return false
  return value.toc.every((row: unknown, i: number) => isRecord(row) && row.no === i + 1 &&
    typeof row.title === 'string' && typeof row.file === 'string' && path.basename(row.file) === row.file &&
    Number.isSafeInteger(row.chars) && row.pages === undefined)
}

// CPU-heavy normalization must not block the shared DSH host. Only the parent
// publishes. Wait for a stopped worker before cleaning its private staging dir.
function stageInWorker(file: string, pending: string, signal: AbortSignal): Promise<NativeBook> {
  return new Promise((resolve, reject: (reason: unknown) => void) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./text-worker.js', import.meta.url), {
      workerData: { file, pending } satisfies ImportJob, execArgv: [],
    })
    const stop = () => { void worker.terminate() }
    signal.addEventListener('abort', stop, { once: true })
    let meta: NativeBook | undefined, failure: unknown
    worker.once('message', (value: unknown) => {
      if (validWorkerResult(value, file)) meta = value
      else failure = new Error('Invalid import worker result')
    })
    worker.once('error', error => { failure = error })
    worker.once('exit', code => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (code || failure || !meta) reject(failure ?? new Error('文本导入中断'))
      else resolve(meta)
    })
  })
}

async function exists(file: string) {
  try {
    await lstat(file)
    return true
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
}

function report(meta: NativeBook, out: string, size: number) {
  const lines = ['读取 ' + path.basename(meta.source) + '  (' + (size / 1048576).toFixed(2) + ' MB) ...']
  if (meta.keptBoth) lines.push('同名书已保留，本次另存为 ' + meta.book)
  lines.push('', '✅ ' + meta.book, '   格式 ' + meta.format + ' · 提取器 ' + meta.extract.extractor,
    '   总字数 ' + number(meta.chars) + ' · 切出 ' + meta.chapters + ' 章 · 平均 ' + number(meta.avg_chars) + ' 字/章',
    ...meta.warnings.map(w => '   ⚠️  ' + w), '   输出 ' + out, '', '   章节目录（前 25 条）：')
  for (const c of meta.toc.slice(0, 25)) {
    const title = Array.from(c.title).slice(0, 38).join('')
    lines.push('   ' + String(c.no).padStart(3) + '. ' + title + ' '.repeat(40 - chars(title)) + ' ' + number(c.chars).padStart(8))
  }
  if (meta.chapters > 25) lines.push('   ... 其余 ' + (meta.chapters - 25) + ' 章见 00_meta.json')
  lines.push('READKIT_ID=' + JSON.stringify(meta.book))
  return lines.join('\n')
}

export async function importText(file: string, library: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const info = await stat(file)
  if (!info.isFile()) throw new Error('请选择普通文本文件')
  const staging = path.join(library, '.readkit', 'imports')
  await mkdir(staging, { recursive: true })
  const temp = await mkdtemp(path.join(staging, 'text-'))
  const pending = path.join(temp, 'book')
  try {
    const meta = structured(file) || info.size > 64 * 1024
      ? await withFileLock(staging, () => stageInWorker(file, pending, signal))
      : await stageText(file, pending, signal)
    const title = meta.book
    for (let version = 1; ; version++) {
      signal.throwIfAborted()
      meta.book = version === 1 ? title : title + ' (' + version + ')'
      meta.keptBoth = version > 1
      const out = path.join(library, meta.book)
      if (await exists(out)) continue
      await writeFile(path.join(pending, '00_meta.json'), nativeLines(JSON.stringify(meta, null, 2)), { signal })
      signal.throwIfAborted()
      try {
        await rename(pending, out)
      } catch (error) {
        // A concurrent publisher owns this nonempty directory. Never remove it.
        if (await exists(out)) continue
        throw error
      }
      return report(meta, out, info.size)
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}
