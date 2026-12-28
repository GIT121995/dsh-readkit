import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { apply } from '../../index.js'
import { selectEvidence } from '../../core/evidence/select.js'

assert.ok(global.gc, 'Run with node --expose-gc')
const diagnose = process.argv.includes('--diagnose')
const rounds = diagnose ? 60 : 20
const round = n => Math.round(n * 100) / 100
function report(label, times) {
  const ordered = times.slice().sort((a, b) => a - b)
  const percentile = p => round(ordered[Math.ceil(p * times.length) - 1])
  console.log(label, { n: times.length, medianMs: percentile(0.5), p95Ms: percentile(0.95), maxMs: percentile(1) })
}
async function measure(label, times, fn) {
  const samples = []
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    const result = await fn(i)
    samples.push(result ?? performance.now() - start)
  }
  report(label, samples)
}

console.log(process.platform, process.arch, process.version)
// New process for each import. Excludes Node startup and DSH service initialization.
await measure('Host module import', rounds, () => {
  const script = "const t=performance.now(); await import('./index.js'); console.log(performance.now()-t)"
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { windowsHide: true, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return Number(result.stdout)
})

if (diagnose) {
  // Separate control processes. Preloading changes the import graph, so these
  // durations are diagnostic controls and must not be subtracted from P95.
  const builtin = [], remaining = []
  for (let i = 0; i < rounds; i++) {
    const script = `
      const start = performance.now()
      await Promise.all(['node:fs', 'node:fs/promises', 'node:path', 'node:url', 'node:crypto'].map(s => import(s)))
      const warmed = performance.now()
      await import('./index.js')
      console.log(JSON.stringify([warmed-start, performance.now()-warmed]))
    `
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
      { windowsHide: true, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const [a, b] = JSON.parse(result.stdout)
    builtin.push(a)
    remaining.push(b)
  }
  report('Node builtins only', builtin)
  report('Import after builtins', remaining)
}

const library = await mkdtemp(path.join(tmpdir(), 'readkit-perf-'))
try {
  const routes = {}
  apply({ tools: { register() {} }, effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } } }, { library })
  const toc = Array.from({ length: 10 }, (_, i) => ({ no: i + 1, title: 'Chapter', file: i + '.md' }))
  const text = '山谷和溪流。'.repeat(10000) + '\nneedle'
  const books = 12
  for (let i = 0; i < books; i++) {
    const dir = path.join(library, 'book' + i)
    await mkdir(path.join(dir, 'chapters'), { recursive: true })
    await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ toc }))
    await Promise.all(toc.map(c => writeFile(path.join(dir, 'chapters', c.file), text)))
  }
  async function search(i) {
    const request = new Request('http://localhost/readkit/api/search?id=book' + i + '&q=needle')
    const data = await (await routes['/readkit/api'].resource(request)).json()
    assert.equal(data.total, toc.length)
    assert.equal(data.results.at(-1).line, 2)
  }
  const heap = () => { global.gc(); return process.memoryUsage().heapUsed }
  await search(0)
  const first = heap()
  await measure('First search per additional book', books - 1, i => search(i + 1))
  const growth = (heap() - first) / 1024 ** 2
  console.log('Retained heap growth from 1 to 12 books (MiB)', round(growth))
  await measure('Repeat search on last book', rounds, () => search(books - 1))
  if (diagnose) {
    const { searchBatches } = await import('../../library-index.js')
    const load = [], scan = [], route = []
    // A 12-book rotation evicts each book before reuse. Use disjoint books
    // for the component probe and the full route, alternating their order.
    async function probe(i) {
      const start = performance.now()
      let hits = 0, matching = 0
      const pattern = /needle/gi
      for await (const batch of searchBatches(path.join(library, 'book' + i))) {
        const before = performance.now()
        for (const chapter of batch) {
          while (pattern.exec(chapter.text)) hits++
        }
        matching += performance.now() - before
      }
      load.push(performance.now() - start - matching)
      scan.push(matching)
      assert.equal(hits, toc.length)
    }
    async function full(i) {
      const start = performance.now()
      await search(i)
      route.push(performance.now() - start)
    }
    for (let i = 0; i < rounds; i++) {
      const book = 2 * i % books
      if (i % 2) await full(book)
      await probe(book + 1)
      if (!(i % 2)) await full(book)
    }
    report('Uncached route', route)
    report('Batch load including decode and line index', load)
    report('Literal match only', scan)
  }
} finally {
  await rm(library, { recursive: true, force: true })
}

// Development-only candidate. Time full selection including tokenization.
for (const size of [300, 3000]) {
  const blocks = Array.from({ length: size }, (_, i) => i === size - 2
    ? '防洪期间限制通行。' : '清晨山谷里的小径一直通向溪流。'.repeat(12))
  const run = () => { assert.ok(selectEvidence(blocks, '防洪期间可以通行吗？').length) }
  run()
  await measure('Offline selector, ' + size + ' blocks', rounds, run)
}
