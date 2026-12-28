// Use one disposable library and separate module caches. Each adjacent
// pair reads the same book, alternating who gets the first OS cache access.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

assert.ok(process.argv[2], 'Pass the exported baseline directory')
// Swap import, registration, warmup and first measured order together.
// Keep baseline/candidate labels fixed when pooling results across processes.
const hosts = ['base', 'candidate']
if (process.argv.includes('--reverse')) hosts.reverse()
const entries = {
  base: pathToFileURL(path.resolve(process.argv[2], 'index.js')),
  candidate: new URL('../../index.js', import.meta.url),
}
const modules = {}
for (const key of hosts) modules[key] = await import(entries[key])
assert.notEqual(modules.base.apply, modules.candidate.apply, 'Use separate build directories')
const library = await mkdtemp(path.join(tmpdir(), 'readkit-search-'))
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return +sorted[Math.ceil(p * sorted.length) - 1].toFixed(3)
}

function search(register) {
  let resource
  register({
    tools: { register() {} }, effect(fn) { fn() },
    webServer: { register(route) { if (route.path === '/readkit/api') resource = route.resource } },
  }, { library, python: 'readkit-test-no-python' })
  return async id => {
    const start = performance.now()
    const request = new Request('http://localhost/readkit/api/search?id=book' + id + '&q=needle')
    const reply = await resource(request)
    const result = await reply.json()
    const elapsed = performance.now() - start
    assert.equal(reply.status, 200)
    assert.equal(result.total, 10)
    assert.equal(result.results.length, 10)
    assert.ok(result.results.every((row, i) => row.line === 2 && row.no === i+1 && row.match === 'needle'))
    return elapsed
  }
}

try {
  // Same dimensions as npm run perf. Rotating 12 books always misses the
  // three-book index. Files may still be in the operating system cache.
  const toc = Array.from({ length: 10 }, (_, i) => ({ no: i+1, title: 'Chapter', file: i + '.md' }))
  const text = '山谷和溪流。'.repeat(10000) + '\nneedle'
  for (let i = 0; i < 12; i++) {
    const dir = path.join(library, 'book' + i)
    await mkdir(path.join(dir, 'chapters'), { recursive: true })
    await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ toc }))
    await Promise.all(toc.map(c => writeFile(path.join(dir, 'chapters', c.file), text)))
  }
  const run = Object.fromEntries(hosts.map(key => [key, search(modules[key].apply)]))
  for (const mode of ['repeat', 'rotate']) {
    if (mode === 'rotate' && process.argv.includes('--repeat-only')) break
    const book = n => mode === 'repeat' ? 11 : n % 12
    for (let n = 0; n < 24; n++) for (const key of hosts) await run[key](book(n))
    const times = { base: [], candidate: [] }
    const deltas = { base: [], candidate: [] }
    for (let block = 0; block < 6; block++) {
      // Flip each book's position on every complete pass.
      const order = block % 2 ? [...hosts].reverse() : hosts
      for (let n = 0; n < 60; n++) {
        for (const key of order) times[key].push(await run[key](book(n)))
      }
      const p95 = key => percentile(times[key].slice(-60), .95)
      const delta = +(p95('candidate') - p95('base')).toFixed(3)
      deltas[order[0]].push(delta)
      console.log(JSON.stringify({ mode, block, first: order[0], delta,
        baseMs: times.base.slice(-60), candidateMs: times.candidate.slice(-60) }))
    }
    for (const key of hosts) {
      const ms = times[key]
      console.log(JSON.stringify({ summary: mode, key, n: ms.length,
        p50: percentile(ms, .5), p95: percentile(ms, .95), p99: percentile(ms, .99),
        max: percentile(ms, 1), p95DeltasWhenFirst: deltas[key] }))
    }
  }
} finally {
  await rm(library, { recursive: true, force: true, maxRetries: 3 })
}
