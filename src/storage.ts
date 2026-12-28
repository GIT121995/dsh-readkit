// Generated from src/storage.ts by npm run build
// Serialize local writes in the DSH host. Publish only complete files.
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Shared guards for files and JSON crossing the library boundary.
export function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const fileLocks = new Map<string, Promise<void>>()
let tempSeq = 0

export function withFileLock<T>(file: string, fn: () => Promise<T>) {
  const previous = fileLocks.get(file) ?? Promise.resolve()
  const run = previous.then(() => fn())
  const tail = run.then(() => undefined, () => undefined)
  fileLocks.set(file, tail)
  tail.then(() => {
    if (fileLocks.get(file) === tail) fileLocks.delete(file)
  })
  return run
}

export async function writeFileAtomic(file: string, data: string | Uint8Array) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${tempSeq++}.tmp`
  try {
    await writeFile(tmp, data)
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

export async function writeJsonAtomic(file: string, value: unknown) {
  await writeFileAtomic(file, JSON.stringify(value, null, 2))
}

// Coordinate the three shared stores with removal and the existing retell lock.
export function withLibraryState<T>(library: string, fn: (job: string) => Promise<T>) {
  const root = path.join(library, '.readkit')
  return withFileLock(path.join(root, 'reading.json'), async () => {
    const job = path.join(root, 'removal-v1')
    const pending = await lstat(job).catch((error: unknown) => {
      if (!missing(error)) throw error
    })
    if (pending) await (await import('./removal.js')).recoverRemoval(job)
    return fn(job)
  })
}
