/** Durable reading state in the existing DSH library, separate from notes and FSRS. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { withFileLock, writeJsonAtomic } from './storage.js'

const modes = new Set(['original', 'parallel', 'zh', 'mixed-zh-en', 'mixed-en-zh', 'annotate'])
const levels = new Set(['A2', 'B1', 'B2', 'C1', 'gk', 'cet4', 'cet6', 'ky'])
const fileFor = library => path.join(library, '.readkit', 'reading.json')
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const unit = n => Number.isFinite(n) && n >= 0 && n <= 1
const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function readingKeys(dir, meta) {
  const identity = [meta.source, meta.chars, meta.toc]
  // The browser cache is scoped to the path. Backups can move to another directory.
  return {
    readingKey: hash([path.resolve(dir), ...identity]),
    edition: hash([path.basename(dir), ...identity]),
  }
}

async function readStore(file) {
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return { schemaVersion: 1, books: {} }
    throw error
  }
  const store = JSON.parse(raw)
  if (store?.schemaVersion !== 1 || !isObject(store.books)) throw new Error('Invalid reading store')
  return store
}

export async function shelfReading(library) {
  try {
    return (await readStore(fileFor(library))).books
  } catch {
    // A damaged file must not hide books, or be overwritten by an empty store.
    return null
  }
}

function requireValid(condition) {
  if (!condition) throw Object.assign(new Error('Invalid reading state'), { status: 400 })
}

function cleanState(input, meta) {
  const chapters = new Map(meta.toc.map(item => [item.no, item.title]))
  requireValid(isObject(input) && chapters.has(input.last) && Number.isSafeInteger(input.updated)
    && input.updated > 0 && modes.has(input.mode) && levels.has(input.level)
    && Number.isInteger(input.ratio) && input.ratio >= 5 && input.ratio <= 30
    && Array.isArray(input.completed) && input.completed.every(no => chapters.has(no))
    && isObject(input.positions))
  const positions = {}
  for (const [key, pos] of Object.entries(input.positions)) {
    requireValid(String(Number(key)) === key && chapters.has(Number(key))
      && unit(pos?.ratio) && modes.has(pos.mode))
    const clean = { ratio: pos.ratio, mode: pos.mode }
    if (pos.block !== undefined) {
      requireValid(Number.isSafeInteger(pos.block) && pos.block >= 0 && unit(pos.fraction)
        && Number.isFinite(pos.gap ?? 0) && (pos.gap ?? 0) >= 0 && (pos.gap ?? 0) <= 100)
      Object.assign(clean, { block: pos.block, fraction: pos.fraction, gap: pos.gap ?? 0 })
    }
    positions[key] = clean
  }
  return {
    last: input.last, title: chapters.get(input.last), updated: input.updated,
    completed: [...new Set(input.completed)], positions,
    mode: input.mode, level: input.level, ratio: input.ratio,
  }
}

export function saveReading(library, dir, body) {
  const file = fileFor(library)
  return withFileLock(file, async () => {
    const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
    const { readingKey, edition } = readingKeys(dir, meta)
    const store = await readStore(file)
    const previous = store.books[edition]
    if (body.readingKey !== readingKey || body.base !== (previous?.updated ?? 0)) {
      throw Object.assign(new Error('Reading state changed'), { status: 409 })
    }
    const state = cleanState(body.state, meta)
    requireValid(state.updated > body.base)
    store.books[edition] = state
    await writeJsonAtomic(file, store)
    return state.updated
  })
}

export function removeReading(library, dir, removeBook) {
  const file = fileFor(library)
  return withFileLock(file, async () => {
    const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
    const { edition } = readingKeys(dir, meta)
    const store = await readStore(file)
    await removeBook()
    if (Object.hasOwn(store.books, edition)) {
      delete store.books[edition]
      await writeJsonAtomic(file, store)
    }
  })
}
