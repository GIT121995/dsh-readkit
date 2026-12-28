import type { BookMeta } from './contracts.js'

type Position = { ratio: number, mode: string, block?: number, gap?: number, fraction?: number }
export type Progress = { last: number, updated: number, completed: number[], mode: string,
  ratio: number, level: string, positions: Record<string, Position> }
type Store = { schemaVersion: 1, books: Record<string, Progress & { title?: string }> }
type Update = { readingKey?: unknown, base?: unknown, state?: unknown }

/** Durable reading state in the existing DSH library, separate from notes and FSRS. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { missing, isRecord as isObject, withLibraryState, writeJsonAtomic } from './storage.js'

const modes = new Set(['original', 'parallel', 'zh', 'mixed-zh-en', 'mixed-en-zh', 'annotate'])
const levels = new Set(['A2', 'B1', 'B2', 'C1', 'gk', 'cet4', 'cet6', 'ky'])
export const readingFile = (library: string) => path.join(library, '.readkit', 'reading.json')
const unit = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1
const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function readingKeys(dir: string, meta: BookMeta) {
  const identity = [meta.source, meta.chars, meta.toc]
  // The browser cache is scoped to the path. Backups can move to another directory.
  return {
    readingKey: hash([path.resolve(dir), ...identity]),
    edition: hash([path.basename(dir), ...identity]),
  }
}

async function readStore(file: string): Promise<Store> {
  let raw
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file))
  } catch (error) {
    if (missing(error)) return { schemaVersion: 1, books: {} }
    throw error
  }
  const store = JSON.parse(raw)
  if (store?.schemaVersion !== 1 || !isObject(store.books)) throw new Error('Invalid reading store')
  return store
}

export async function shelfReading(library: string) {
  try {
    return await withLibraryState(library, async () => (await readStore(readingFile(library))).books)
  } catch {
    // A damaged file must not hide books, or be overwritten by an empty store.
    return null
  }
}

function requireValid(condition: boolean): asserts condition {
  if (!condition) throw Object.assign(new Error('Invalid reading state'), { status: 400 })
}

function cleanState(input: unknown, meta: BookMeta) {
  const chapters = new Map(meta.toc.map(item => [item.no, item.title]))
  requireValid(isObject(input) && typeof input.last === 'number' && typeof input.updated === 'number'
    && typeof input.mode === 'string' && typeof input.level === 'string' && typeof input.ratio === 'number'
    && chapters.has(input.last) && Number.isSafeInteger(input.updated)
    && input.updated > 0 && modes.has(input.mode) && levels.has(input.level)
    && Number.isInteger(input.ratio) && input.ratio >= 5 && input.ratio <= 30
    && Array.isArray(input.completed) && input.completed.every((no: unknown): no is number => typeof no === 'number' && chapters.has(no))
    && isObject(input.positions))
  const positions: Record<string, Position> = {}
  for (const [key, pos] of Object.entries(input.positions)) {
    requireValid(isObject(pos) && typeof pos.mode === 'string' && String(Number(key)) === key && chapters.has(Number(key))
      && unit(pos?.ratio) && modes.has(pos.mode))
    const clean = { ratio: pos.ratio, mode: pos.mode }
    if (pos.block !== undefined) {
      const gap = pos.gap ?? 0
      requireValid(typeof pos.block === 'number' && Number.isSafeInteger(pos.block) && pos.block >= 0 && pos.fraction !== undefined && unit(pos.fraction)
        && typeof gap === 'number' && Number.isFinite(gap) && gap >= 0 && gap <= 100)
      Object.assign(clean, { block: pos.block, fraction: pos.fraction, gap })
    }
    positions[key] = clean
  }
  return {
    last: input.last, title: chapters.get(input.last), updated: input.updated,
    completed: [...new Set(input.completed)], positions,
    mode: input.mode, level: input.level, ratio: input.ratio,
  }
}

export function saveReading(library: string, dir: string, body: Update) {
  const file = readingFile(library)
  return withLibraryState(library, async () => {
    const meta: BookMeta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
    const { readingKey, edition } = readingKeys(dir, meta)
    const store = await readStore(file)
    const previous = store.books[edition]
    if (Object.hasOwn(store.books, edition) && (!isObject(previous) || !Number.isSafeInteger(previous.updated))) {
      throw new Error('Invalid reading record')
    }
    if (body.readingKey !== readingKey || body.base !== (previous?.updated ?? 0)) {
      throw Object.assign(new Error('Reading state changed'), { status: 409 })
    }
    const state = cleanState(body.state, meta)
    requireValid(state.updated > body.base)
    store.books[edition] = { ...previous, ...state }
    await writeJsonAtomic(file, store)
    return state.updated
  })
}
