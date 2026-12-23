// Serialize local writes in the DSH host. Publish only complete files.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const fileLocks = new Map()
let tempSeq = 0

export function withFileLock(file, fn) {
  const previous = fileLocks.get(file) ?? Promise.resolve()
  const run = previous.then(() => fn())
  const tail = run.then(() => undefined, () => undefined)
  fileLocks.set(file, tail)
  tail.then(() => {
    if (fileLocks.get(file) === tail) fileLocks.delete(file)
  })
  return run
}

export async function writeFileAtomic(file, data) {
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

export async function writeJsonAtomic(file, value) {
  await writeFileAtomic(file, JSON.stringify(value, null, 2))
}
