// Generated from src/book-import.ts by npm run build
import { writeFile } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { homedir } from 'node:os'
import path from 'node:path'

export function uploadFileName(raw: unknown) {
  const name = path.basename(String(raw ?? '').replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
  if (!name) return ''
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length).replace(/[. ]+$/g, '').slice(0, 100)
  return `${stem || 'book'}${ext}`
}

// writeFile pulls the next chunk only after the previous write completes.
// Drain oversized bodies so the HTTP connection can still deliver the 413.
export async function stageUpload(req: Readable, file: string, limit: number) {
  let size = 0
  async function* chunks(): AsyncGenerator<Uint8Array | string, void, unknown> {
    const body: AsyncIterable<unknown> = req
    for await (const chunk of body) {
      if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) throw new TypeError('Invalid upload chunk')
      size += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
      if (size <= limit) yield chunk
    }
  }
  try {
    await writeFile(file, chunks(), { flag: 'wx' })
  } catch (error) {
    if (req.errored || !req.readableEnded && req.destroyed) {
      return { code: 'BAD_BODY', error: '上传中断' }
    }
    throw error
  }
  if (size > limit) return { code: 'TOO_LARGE', error: '文件超过 50 MB' }
  if (!size) return { code: 'EMPTY_FILE', error: '文件为空' }
}

const native = new Set(['.txt', '.md', '.markdown', '.epub', '.docx', '.html', '.htm', '.xhtml'])
export function supportedUpload(name: string) {
  const ext = path.extname(name).toLowerCase()
  return native.has(ext) || ['.pdf', '.mobi', '.azw3', '.fb2'].includes(ext)
}

const timeout = 1_800_000
type Context = { root: string, library: string, lifetime: AbortSignal }
type Adapter = (argv: string[], signal: AbortSignal, timeout: number) => Promise<string>

export async function importBook(config: Context, file: string, request: AbortSignal | undefined, python: Adapter) {
  if (!file) throw new Error('ingest 需要 file 参数（书籍文件的绝对路径）')
  const signals = [config.lifetime, AbortSignal.timeout(timeout)]
  if (request) signals.push(request)
  const signal = AbortSignal.any(signals)
  signal.throwIfAborted()
  const legacy = () => python(['ingest', file, '--out', config.library, '--report-id'], signal, timeout)
  const ext = path.extname(file).toLowerCase()
  if (ext === '.pdf') {
    const { schedulePdf, QueueFull } = await import('./model-tasks.js')
    try {
      return await schedulePdf(config, signal, legacy)
    } catch (error) {
      if (error instanceof QueueFull) throw new Error('PDF 导入队列已满，请稍后重试')
      throw error
    }
  }
  if (!native.has(ext)) return legacy()
  const { importText } = await import('./text-import.js')
  const source = /^~[\\/]/.test(file) ? path.join(homedir(), file.slice(2)) : path.resolve(config.root, file)
  try {
    return await importText(source, config.library, signal)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'DOCUMENT_FALLBACK')) throw error
    signal.throwIfAborted()
    try {
      return await legacy()
    } catch (cause) {
      throw new Error(error.message + '。' + (cause instanceof Error ? cause.message : String(cause)))
    }
  }
}
