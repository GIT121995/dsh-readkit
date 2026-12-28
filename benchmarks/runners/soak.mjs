// node --expose-gc benchmarks/runners/soak.mjs [seconds]
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { apply } from '../../index.js'

const duration = Number(process.argv[2] ?? 300)
assert.ok(global.gc && Number.isFinite(duration) && duration > 0)
const library = await mkdtemp(path.join(tmpdir(), 'readkit-soak-'))
const routes = {}, dispose = []
const base = '/readkit/api'
async function get(url) {
  const res = await routes[base].resource(new Request('http://localhost' + base + '/' + url))
  assert.equal(res.status, 200)
  return res.json()
}
async function post(route, body) {
  const url = base + '/' + route
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    url, method: 'POST', headers: { 'content-type': 'application/json' },
  })
  let status, result
  await routes[url].handler(req, { writeHead(n) { status = n }, end(raw) { result = JSON.parse(String(raw)) } })
  assert.equal(status, 200, JSON.stringify(result))
  return result
}
try {
  const toc = Array.from({ length: 6 }, (_, i) => ({ no: i+1, title: 'Chapter', file: i + '.md', chars: 40000 }))
  for (let i = 0; i < 12; i++) {
    const book = 'book' + i, dir = path.join(library, book)
    await mkdir(path.join(dir, 'chapters'), { recursive: true })
    await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ book, toc, chapters: toc.length, chars: 240000 }))
    for (const c of toc) await writeFile(path.join(dir, 'chapters', c.file),
      '# Chapter\n\n' + '山谷河流'.repeat(10000) + '\nneedle ' + book)
  }
  apply({ tools: { register() {} }, effect(fn) { const end = fn(); if (typeof end === 'function') dispose.push(end) },
    webServer: { register(r) { routes[r.path] = r } } }, { library, python: 'missing-for-soak' })
  const start = performance.now()
  const elapsed = () => (performance.now()-start)/1000
  let cycles = 0, next = 30, peak = 0, updates = 0
  function report() {
    global.gc()
    const { heapUsed, rss } = process.memoryUsage()
    const mib = n => +(n/2**20).toFixed(2)
    console.log({ seconds: Math.round(elapsed()), cycles, updates, heap: mib(heapUsed), rss: mib(rss), peak: mib(peak) })
  }
  do {
    const id = 'book' + (cycles % 12), no = 1 + (Math.floor(cycles/12) % toc.length)
    const chapter = await get('chapter?id=' + id + '&no=' + no)
    assert.ok(chapter.text.endsWith('needle ' + id))
    assert.equal((await get('search?id=' + id + '&q=needle')).total, toc.length)
    if (cycles % 13 === 0) {
      const books = (await get('books')).books
      assert.equal(books.length, 12)
      const book = books.find(b => b.id === id)
      await post('reading', { id, readingKey: book.readingKey, base: book.reading?.updated ?? 0,
        state: { last: no, updated: cycles+1, positions: {}, completed: [no], mode: 'original', ratio: 15, level: 'B2' } })
      const ref = { id, no, sourceHash: chapter.sourceHash }
      const history = await post('retell', { ...ref, action: 'list' })
      const saved = await post('retell', { ...ref, action: 'save', base: history.versions.length, text: 'version ' + cycles })
      assert.equal(saved.versions.length, history.versions.length + 1)
      updates++
    }
    cycles++
    peak = Math.max(peak, process.memoryUsage.rss())
    if (elapsed() >= next) { report(); next += 30 }
    await wait(25)
  } while (elapsed() < duration)
  report()
} finally {
  dispose.forEach(fn => fn())
  await rm(library, { recursive: true, force: true, maxRetries: 3 })
}
