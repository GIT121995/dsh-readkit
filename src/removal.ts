// Generated from src/removal.ts by npm run build
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseBookmarks } from './bookmarks.js'
import { missing, isRecord as object, withFileLock, withLibraryState } from './storage.js'

const files = ['reading.json', 'bookmarks.json', 'learning-cache.json'] as const
type File = typeof files[number]
type Plan = Partial<Record<File, { before: string, after: string }>>
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

async function info(file: string) {
  try {
    const stat = await lstat(file)
    if (stat.isSymbolicLink()) throw new Error('Linked removal path')
    return stat
  } catch (error) {
    if (missing(error)) return
    throw error
  }
}

function prune(file: File, bytes: Buffer, id: string, edition: string) {
  if (file === 'bookmarks.json') {
    const marks = parseBookmarks(bytes)
    if (!Object.hasOwn(marks, id)) return
    delete marks[id]
    return marks
  }
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (error) {
    if (file === 'learning-cache.json') return // Damaged derived cache is disposable.
    throw error
  }
  if (file === 'reading.json') {
    if (!object(data) || data.schemaVersion !== 1 || !object(data.books)) throw new Error('Invalid reading store')
    if (!Object.hasOwn(data.books, edition)) return
    delete data.books[edition]
    return data
  }
  if (!object(data) || !object(data.generated)) return
  let changed = false
  for (const key of Object.keys(data.generated)) {
    if (key.startsWith(id + '|')) {
      delete data.generated[key]
      changed = true
    }
  }
  if (changed) return data
}

// Only fixed local filenames are used, never paths from the journal. A book
// inside the private directory is the commit point. Mark it before cleanup
// so an interrupted recursive delete cannot be mistaken for a rollback.
export async function recoverRemoval(job: string) {
  const root = path.dirname(job)
  await info(root)
  if (!(await info(job))?.isDirectory()) throw new Error('Invalid removal directory')
  const owner = path.join(job, 'readkit-v1')
  if (!(await info(owner))?.isFile()) {
    // An exit immediately after mkdir can leave an empty directory. Never
    // clean unknown files from an unrelated directory with the same name.
    await rmdir(job)
    return
  }
  const pending = path.join(job, 'pending')
  const done = path.join(job, 'done')
  const book = path.join(job, 'book')
  const committed = await info(book)
  if (await info(pending)) {
    const plan = JSON.parse(await readFile(pending, 'utf8'))
    if (!object(plan) || plan.version !== 1 || !object(plan.files)) throw new Error('Invalid removal journal')
    if (Object.keys(plan.files).some(key => !files.some(file => key === file))) throw new Error('Invalid removal file')
    // Validate the entire plan before consuming any backup or deleting
    // the moved book. A previous rollback may already have restored a file.
    const restore: [string, string][] = []
    for (const name of files) {
      const entry = plan.files[name]
      const saved = path.join(job, name)
      const backup = await info(saved)
      if (entry === undefined && !backup && !await info(saved + '.next')) continue
      if (!object(entry) || ![entry.before, entry.after].every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))) {
        throw new Error('Invalid removal record')
      }
      const dest = path.join(root, name)
      await info(dest)
      const current = hash(await readFile(dest))
      if (!committed && current === entry.before) continue
      if (current !== entry.after || !backup?.isFile() || hash(await readFile(saved)) !== entry.before) {
        throw new Error('Removal recovery conflict: ' + name)
      }
      if (!committed) restore.push([saved, dest])
    }
    if (committed) await rename(pending, done)
    else {
      for (const [saved, dest] of restore) await rename(saved, dest)
      await rm(pending)
    }
  }
  if (committed) {
    if (!(await info(done))?.isFile()) throw new Error('Missing removal marker')
    await rm(book, { recursive: true, maxRetries: 3 })
  }
  for (const name of files) {
    await rm(path.join(job, name), { force: true })
    await rm(path.join(job, name + '.next'), { force: true })
  }
  await rm(path.join(job, 'plan.tmp'), { force: true })
  await rm(done, { force: true })
  await rm(owner)
  await rmdir(job)
}

export function removeBook(library: string, dir: string, identify: (dir: string) => Promise<string>) {
  return withFileLock(dir, () => withLibraryState(library, async job => {
    const root = path.dirname(job)
    await info(root)
    if (!(await info(dir))?.isDirectory()) throw new Error('Invalid book directory')
    const edition = await identify(dir)
    await mkdir(root, { recursive: true })
    await mkdir(job)
    try {
      await writeFile(path.join(job, 'readkit-v1'), '', { flag: 'wx' })
      const plan: Plan = {}
      for (const name of files) {
        const dest = path.join(root, name)
        if (!await info(dest)) continue
        const bytes = await readFile(dest)
        const updated = prune(name, bytes, path.basename(dir), edition)
        if (!updated) continue
        const next = Buffer.from(JSON.stringify(updated, null, 2))
        plan[name] = { before: hash(bytes), after: hash(next) }
        await writeFile(path.join(job, name), bytes, { flag: 'wx' })
        await writeFile(path.join(job, name + '.next'), next, { flag: 'wx' })
      }
      const temp = path.join(job, 'plan.tmp')
      await writeFile(temp, JSON.stringify({ version: 1, files: plan }), { flag: 'wx' })
      await rename(temp, path.join(job, 'pending'))
      for (const name of files) {
        if (plan[name]) await rename(path.join(job, name + '.next'), path.join(root, name))
      }
      await rename(dir, path.join(job, 'book'))
    } catch (error) {
      await recoverRemoval(job)
      throw error
    }
    // Already committed. If cleanup fails, retry on the next state access.
    await recoverRemoval(job).catch(() => {})
  }))
}
