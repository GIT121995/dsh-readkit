// Generated from src/publication.ts by npm run build
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { missing, withFileLock } from './storage.js'

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')

// Both writers follow .publish-v1. Until the writer moves the last
// manifest, offline readers use the matching prior body, never the new draft.
export async function publishedBytes(file: string, signal?: AbortSignal): Promise<Buffer> {
  const job = path.join(path.dirname(file), '.publish-v1')
  const live = () => readFile(file, { signal })
  try {
    if (!(await lstat(job)).isDirectory()) throw new Error('Invalid publication directory')
    await lstat(path.join(job, 'commit'))
  } catch (error) {
    if (missing(error)) return live()
    throw error
  }
  try {
    const plan: unknown = JSON.parse(await readFile(path.join(job, 'plan.json'), { encoding: 'utf8', signal }))
    if (!Array.isArray(plan) || !plan.length || plan.length > 2) throw new Error('Invalid publication journal')
    const i = plan.findIndex((row: unknown) => Array.isArray(row) && row[0] === path.basename(file))
    if (i < 0) return live()
    const entry: unknown = plan[i]
    if (!Array.isArray(entry) || entry.length !== 3 ||
        (entry[1] !== null && typeof entry[1] !== 'string') || typeof entry[2] !== 'string') {
      throw new Error('Invalid publication journal')
    }
    const before: string | null = entry[1]
    const after: string = entry[2]
    const body = await live()
    const current = hash(body)
    if (current === before) return body
    if (current !== after || !before) throw new Error('Publication conflict')
    const backup = path.join(job, 'old' + i)
    if (!(await lstat(backup)).isFile()) throw new Error('Invalid publication backup')
    const bytes = await readFile(backup, { signal })
    if (hash(bytes) !== before) throw new Error('Publication backup changed')
    return bytes
  } catch (error) {
    if (missing(error)) {
      // The writer may have finished or rolled back while we were reading.
      const pending = await lstat(path.join(job, 'commit')).catch((e: unknown) => {
        if (!missing(e)) throw e
      })
      if (!pending) return live()
    }
    throw error
  }
}

// All edition writers use the same nonempty lock directory. Publish the
// owner name atomically. A stale cleaner can unlink only the token it saw.
const lockName = '.edition-write-v1'
const conflict = () => new Error('发布冲突，请保留现场并检查书库')
async function info(file: string) {
  return lstat(file).catch((error: unknown) => { if (!missing(error)) throw error })
}

export async function editionWrite<T>(book: string, run: () => Promise<T>) {
  return withFileLock(book, async () => {
    const lock = path.join(book, lockName)
    const token = process.pid + '-' + randomBytes(12).toString('hex')
    const temp = await mkdtemp(path.join(book, '.publishing-'))
    try {
      await writeFile(path.join(temp, token), '', { flag: 'wx' })
      const existing = await info(lock)
      if (existing) {
        if (!existing.isDirectory()) throw conflict()
        const names = await readdir(lock)
        if (names.length) {
          const owner = names[0]
          if (names.length !== 1 || !/^[1-9]\d{0,9}-[a-f0-9]{24}$/.test(owner)) throw conflict()
          const pid = Number(owner.split('-')[0])
          if (pid > 2147483647) throw conflict()
          try {
            process.kill(pid, 0)
            throw new Error('其他进程正在写入此书，请稍后重试')
          } catch (error) {
            if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
          }
          await unlink(path.join(lock, owner))
        }
        await rmdir(lock)
      }
      await rename(temp, lock)
    } catch (error) {
      await rm(temp, { recursive: true, force: true })
      throw error
    }
    try { return await run() }
    finally {
      // Detach while still nonempty. Another writer can immediately reuse
      // the public path without racing the last owner's cleanup.
      await moveDirectory(lock, temp)
      await unlink(path.join(temp, token))
      await rmdir(temp)
    }
  })
}

// Check each component before descending, including Windows junctions.
export async function directory(root: string, parts: string[], create = false) {
  let dir = root
  for (const name of parts) {
    if (!name || /[\\/:]/.test(name) || name === '.' || name === '..') throw conflict()
    dir = path.join(dir, name)
    const entry = await info(dir)
    if (entry && !entry.isDirectory()) throw conflict()
    if (!entry && create) await mkdir(dir)
  }
  return dir
}

export async function regular(file: string) {
  const entry = await info(file)
  if (!entry) return null
  if (!entry.isFile()) throw conflict()
  return readFile(file)
}
const version = (bytes: Buffer | null) => bytes && hash(bytes)
type RecordRow = [string, string | null, string]
function row(value: unknown): RecordRow {
  if (!Array.isArray(value) || value.length !== 3) throw conflict()
  const [name, before, after]: unknown[] = value
  const digest = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
  if (typeof name !== 'string' || !name || /[\\/:\0]/.test(name)
      || (before !== null && !digest(before)) || !digest(after)) throw conflict()
  return [name, before, after]
}
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n')
type Manifest = '00_translation.json' | 'meta.json'
const validBody = (name: string, manifest: Manifest) =>
  manifest === 'meta.json' ? name === 'index.html' : /^[^\\/:\0]+\.md$/.test(name)

// A Windows reader can briefly hold a handle to a journal member.
async function moveDirectory(from: string, to: string) {
  for (let delay = 10; ; delay *= 2) {
    try { return await rename(from, to) }
    catch (error) {
      if (process.platform !== 'win32' || delay > 160 || !(error instanceof Error)
          || !('code' in error) || !['EPERM', 'EACCES', 'EBUSY'].includes(String(error.code))
          || await info(to)) throw error
      await pause(delay)
    }
  }
}

// Only under the book lock. Validate the complete rollback before touching
// either body. A second interruption can resume after any individual move.
export async function recoverPublication(dir: string, manifest: Manifest) {
  const job = path.join(dir, '.publish-v1')
  const entry = await info(job)
  if (!entry) return
  if (!entry.isDirectory()) throw conflict()
  const read = async (name: string): Promise<unknown> => {
    const file = path.join(job, name)
    if (!(await lstat(file)).isFile()) throw conflict()
    return JSON.parse(await readFile(file, 'utf8'))
  }
  const records = await read('plan.json')
  if (!Array.isArray(records) || !records.length || records.length > 2) throw conflict()
  for (const entry of await readdir(job, { withFileTypes: true })) {
    if (records.length === 1 && /^(?:old|new)1$/.test(entry.name)) throw conflict()
    if (!entry.isFile() || !/^(?:plan\.json|manifest\.json|commit|(?:old|new)[01])$/.test(entry.name)) throw conflict()
  }
  const [name, before, after] = row(await read('manifest.json'))
  const pending = await regular(path.join(job, 'commit'))
  if (name !== manifest || version(await regular(path.join(dir, name))) !== (pending ? before : after)
      || (pending && hash(pending) !== after)) throw conflict()
  const restore: Array<() => Promise<void>> = []
  const seen = new Set<string>()
  for (const [i, item] of records.entries()) {
    const [body, old, next] = row(item)
    if (!validBody(body, manifest) || seen.has(body.toLowerCase())) throw conflict()
    seen.add(body.toLowerCase())
    const file = path.join(dir, body)
    const current = version(await regular(file))
    if (pending && current === old) continue
    if (current !== next) throw conflict()
    if (!pending) continue
    if (old === null) restore.push(() => unlink(file))
    else {
      const backup = path.join(job, 'old' + i)
      if (version(await regular(backup)) !== old) throw conflict()
      restore.push(() => rename(backup, file))
    }
  }
  for (const action of restore) await action()
  const temp = await mkdtemp(path.join(dir, '.publishing-'))
  await moveDirectory(job, path.join(temp, 'finished'))
  await rm(temp, { recursive: true, force: true })
}

// Same .publish-v1 bytes and commit point as readkit.py. Never roll back
// after the manifest move, even if detaching the journal fails.
export async function publishFiles(dir: string, manifest: Manifest, previous: Buffer | null,
    data: unknown, bodies: Map<string, Buffer>, check: () => Promise<void>) {
  const temp = await mkdtemp(path.join(dir, '.publishing-'))
  const job = path.join(dir, '.publish-v1')
  const target = path.join(dir, manifest)
  const plan: RecordRow[] = []
  const commit = encoded(data)
  try {
    await writeFile(path.join(temp, 'commit'), commit)
    await writeFile(path.join(temp, 'manifest.json'), encoded([manifest, version(previous), hash(commit)]))
    for (const [name, bytes] of bodies) {
      if (!validBody(name, manifest)) throw conflict()
      const old = await regular(path.join(dir, name))
      if (old) await writeFile(path.join(temp, 'old' + plan.length), old)
      await writeFile(path.join(temp, 'new' + plan.length), bytes)
      plan.push([name, version(old), hash(bytes)])
    }
    await writeFile(path.join(temp, 'plan.json'), encoded(plan))
    if (version(await regular(target)) !== version(previous)) throw conflict()
    for (const [name, old] of plan) {
      if (version(await regular(path.join(dir, name))) !== old) throw conflict()
    }
    await check()
    await moveDirectory(temp, job)
    try {
      for (const [i, [name]] of plan.entries()) await rename(path.join(job, 'new' + i), path.join(dir, name))
      await rename(path.join(job, 'commit'), target)
    } catch (error) {
      await recoverPublication(dir, manifest)
      throw error
    }
    await moveDirectory(job, temp).catch(() => {})
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}
