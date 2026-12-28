// Staged PDF ownership transfers from the request to the plugin. Only a
// completed publish enters the book namespace. No resident worker.
import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { Config } from './host.js'
import { importBook, uploadFileName } from './book-import.js'
import { callPython } from './python.js'
import { missing, withFileLock, writeFileAtomic, writeJsonAtomic } from './storage.js'
import { bookDir } from './library-index.js'

type Ticket = { id: string, name: string, created: number, error?: string, book?: string }
type Progress = { stage: string, done: number, total: number, pid: number }
const active = new Map<string, Promise<void>>()
const jobs = (c: Config) => path.join(c.library, '.readkit', 'imports')
const key = /^job-[A-Za-z0-9_-]{6}$/
const ticket = (dir: string) => path.join(dir, 'scan.json')
async function read<T>(file: string): Promise<T | undefined> {
  try {
    if (!(await lstat(file)).isFile()) throw Error('Invalid import file')
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    if (!missing(e)) throw e
  }
}
function running(pid?: number) {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

// Polling and worker completion can overlap. Do not replace a ticket while
// this host has it open on Windows, or observe an old ticket after settlement.
function save(dir: string, t: Ticket) {
  return withFileLock(ticket(dir), async () => {
    for (let attempt = 0; ; attempt++) {
      try { return await writeJsonAtomic(ticket(dir), t) }
      catch (e) {
        const code = e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : ''
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(code || '')) throw e
        await pause(25 * 2 ** attempt)
      }
    }
  })
}

function get(c: Config, id: string) {
  if (!key.test(id)) throw Error('Invalid job')
  const dir = path.join(jobs(c), id)
  return withFileLock(ticket(dir), () => inspect(c, dir, id))
}

async function inspect(c: Config, dir: string, id: string) {
  if (!(await lstat(dir)).isDirectory()) throw Error('Invalid directory')
  const t = await read<Ticket>(ticket(dir))
  if (!t || t.id !== id || t.name !== uploadFileName(t.name) || !/\.pdf$/i.test(t.name)) throw Error('Invalid task')
  const file = path.join(dir, t.name)
  if (!(await lstat(file)).isFile()) throw Error('Missing upload')
  const p = await read<Progress>(path.join(dir, 'progress.json'))
    ?? await read<Progress>(path.join(dir, 'queued.json'))
  const busy = active.has(dir) || (!t.error && !t.book && running(p?.pid))
  let book = t.book
  if (!book && !busy) {
    const target = await read<string>(path.join(dir, 'publish.json'))
    if (target && (await read<{source: string}>(path.join(bookDir(c.library, target), '00_meta.json')))?.source === file) book = target
  }
  const state = book ? 'ready' : busy ? 'running' : t.error ? 'failed' : 'interrupted'
  const info = { id, name: t.name, created: t.created, state, book, error: t.error,
    total: p?.total ?? 0, done: book ? p?.total : p?.done ?? 0, stage: p?.stage }
  return { dir, file, t, info }
}

export async function listScans(c: Config) {
  const entries = await readdir(jobs(c)).catch((e: unknown) => { if (missing(e)) return []; throw e })
  const result = []
  for (const id of entries) {
    if (!key.test(id)) continue
    // A synchronous upload or a partial HTTP body has no durable ticket.
    const job = await get(c, id).catch(() => undefined)
    if (job) result.push(job.info)
  }
  return result.sort((a, b) => b.created - a.created)
}

async function launch(c: Config, dir: string, t: Ticket) {
  const file = path.join(dir, t.name)
  await save(dir, t)
  // A queued book can be read before the previous book releases the OCR slot.
  let preparing: Promise<void> | undefined
  let started = false
  const delay = setTimeout(() => {
    preparing = render(c, dir, file, 1, () => started).then(async result => {
      if (!result || started) return
      await writeFileAtomic(path.join(dir, 'first.png'), result.bytes)
      await writeJsonAtomic(path.join(dir, 'queued.json'), { stage: 'queued', total: result.total, done: 0, imageBytes: result.bytes.length })
    }).catch(() => {})
  }, 800)
  const work = importBook(c, file, undefined, async (argv, signal, timeout) => {
    started = true
    clearTimeout(delay)
    await preparing
    return callPython(c, [...argv, '--progressive'], signal, timeout)
  })
    .then(output => {
      const id = JSON.parse(output.split('\nREADKIT_ID=').at(-1)!)
      bookDir(c.library, id)
      return save(dir, { ...t, book: id })
    }).catch(async (e: unknown) => {
      clearTimeout(delay)
      await preparing
      if (!c.lifetime.aborted) {
        const detail = String(e instanceof Error ? e.message : e).trim().split('\n').pop()!
        const error = detail.includes(dir) || !detail ? 'PDF import failed' : detail.slice(-200)
        await save(dir, { ...t, error })
      }
    }).catch(() => {}).finally(() => active.delete(dir))
  active.set(dir, work)
  return { ...t, state: 'running', total: 0, done: 0 }
}

export function startScan(c: Config, dir: string, name: string) {
  return withFileLock(jobs(c), async () => {
    if ((await listScans(c)).filter(j => j.state !== 'ready').length >= 5) throw Error('PDF queue full')
    return launch(c, dir, { id: path.basename(dir), name, created: Date.now() })
  })
}

export function changeScan(c: Config, id: string, action: string) {
  return withFileLock(jobs(c), async () => {
    const { dir, t, info } = await get(c, id)
    if (info.state === 'running') throw Error('Import in progress')
    if (action === 'clear') {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
      return null
    }
    if (action !== 'retry' || info.book) throw Error('Invalid action')
    return launch(c, dir, { id, name: t.name, created: t.created })
  })
}

export async function scanPage(c: Config, id: string, page: number, text: boolean) {
  const { dir, file, info } = await get(c, id)
  if (!Number.isSafeInteger(page) || page < 1 || page > (info.total || 1)) throw Error('Invalid page')
  if (text) {
    const stage = info.stage
    if (!stage || !['rapidocr','windows','vision','tesseract'].includes(stage)) return null
    return (await read<string>(path.join(dir, stage + '-' + page + '.json'))) ?? null
  }
  if (page === 1) {
    async function image(name: string) {
      const first = path.join(dir, name)
      if (!(await lstat(first)).isFile()) throw Error('Invalid preview')
      return readFile(first)
    }
    try { return await image('first.png') }
    catch (e) {
      // Previously queued previews used their own filename.
      if (info.stage !== 'queued' || !missing(e)) throw e
      return image('queued.png')
    }
  }
  return (await render(c, dir, file, page))!.bytes
}

function render(c: Config, dir: string, file: string, page: number, skip?: () => boolean) {
  return withFileLock(jobs(c) + ':preview', async () => {
    if (skip?.()) return
    const tmp = await mkdtemp(path.join(dir, 'page-'))
    try {
      const count = await callPython(c, ['render', file, '--preview', '--pages', String(page), '--out', tmp], c.lifetime, 30000)
      return { bytes: await readFile(path.join(tmp, 'page.png')), total: Number(count) }
    } finally { await rm(tmp, { recursive: true, force: true }) }
  })
}
