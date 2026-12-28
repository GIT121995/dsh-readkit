// Generated from src/bookmarks.ts by npm run build
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { missing, isRecord, withFileLock, withLibraryState, writeJsonAtomic } from './storage.js'
import type { TocEntry } from './contracts.js'

interface Bookmark {
  no: number
  title: string
  offset: number
  excerpt: string
  createdAt: string
}
type Store = Record<string, Bookmark[]>
const fileFor = (library: string) => path.join(library, '.readkit', 'bookmarks.json')
const order = (a: Bookmark, b: Bookmark) => a.no - b.no

function validBookmark(value: unknown): value is Bookmark {
  return isRecord(value) && typeof value.no === 'number' && Number.isSafeInteger(value.no) && value.no > 0
    && typeof value.title === 'string' && typeof value.offset === 'number'
    && Number.isSafeInteger(value.offset) && value.offset >= 0
    && typeof value.excerpt === 'string' && typeof value.createdAt === 'string'
}

export function parseBookmarks(bytes: Uint8Array): Store {
  const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!isRecord(data)) throw new Error('Invalid bookmarks')
  const store: Store = Object.create(null)
  for (const [key, list] of Object.entries(data)) {
    if (!Array.isArray(list) || !list.every(validBookmark)) throw new Error('Invalid bookmarks')
    store[key] = list
  }
  return store
}

async function load(file: string): Promise<Store> {
  try {
    return parseBookmarks(await readFile(file))
  } catch (error) {
    if (missing(error)) return Object.create(null)
    throw Object.assign(new Error('Cannot read bookmarks'), { status: 500, cause: error })
  }
}

function list(data: Store, id: string) {
  return (data[id] ?? []).map(({ no, title, offset, excerpt, createdAt }) =>
    ({ no, title, offset, excerpt, createdAt })).sort(order)
}

export async function bookmarks(library: string, id: string) {
  return withLibraryState(library, async () => list(await load(fileFor(library)), id))
}

async function update<T>(library: string, change: (data: Store) => Promise<[boolean, T]>) {
  const file = fileFor(library)
  return withLibraryState(library, async () => {
    const data = await load(file)
    const [changed, result] = await change(data)
    if (changed) await writeJsonAtomic(file, data)
    return result
  })
}

export async function putBookmark(library: string, id: string, dir: string,
  getChapter: () => Promise<TocEntry | undefined>, position: unknown) {
  // Removal takes the same locks in book -> bookmarks order.
  return withFileLock(dir, async () => {
    const chapter = await getChapter()
    if (!chapter) return null
    if (!Number.isSafeInteger(chapter.no) || chapter.no < 1 || typeof chapter.title !== 'string') {
      throw new Error('Invalid chapter')
    }
    const text = await readFile(path.join(dir, 'chapters', path.basename(chapter.file)), 'utf8')
    const raw = Number(position ?? 0)
    const offset = Math.min(text.length, Math.max(0, Number.isFinite(raw) ? Math.round(raw) : 0))
    const excerptOf = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 80)
    const excerpt = excerptOf(text.slice(offset, offset + 80))
      || excerptOf(text.slice(Math.max(0, offset - 80), offset)) || chapter.title
    const mark = { no: chapter.no, title: chapter.title, offset, excerpt, createdAt: new Date().toISOString() }
    return update<Bookmark>(library, async data => {
      const rest = (data[id] ?? []).filter(item => item.no !== mark.no)
      data[id] = [...rest, mark].sort(order)
      return [true, mark]
    })
  })
}

export function deleteBookmark(library: string, id: string, no: number) {
  return update<{ removed: boolean, bookmarks: Bookmark[] }>(library, async data => {
    const current = data[id] ?? []
    const next = current.filter(item => item.no !== no)
    const removed = next.length !== current.length
    if (next.length) data[id] = next
    else delete data[id]
    return [removed, { removed, bookmarks: list(data, id) }]
  })
}
