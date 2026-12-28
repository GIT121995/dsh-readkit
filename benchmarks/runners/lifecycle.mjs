// node --expose-gc benchmarks/runners/lifecycle.mjs [cycles]
// Mock DSH registration and model transport, use the real HTTP handlers and disk.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setImmediate as tick } from 'node:timers/promises'
import { apply } from '../../index.js'

const count = Number(process.argv[2] ?? 100)
assert.ok(global.gc && Number.isInteger(count) && count > 0)
const library = await mkdtemp(path.join(tmpdir(), 'rk-lifecycle-'))
const dir = path.join(library, 'Sample')
const body = '# Sample\n\n' + '山谷河流。'.repeat(8000) + 'needle'
const api = '/readkit/api'
const retained = []
let starts = 0, stops = 0, peak = 0

async function cycle(n) {
  const routes = new Map(), cleanup = []
  const ready = Promise.withResolvers()
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'fixture' }) },
    llm: { async *stream({ signal }) {
      starts++
      if (starts - stops === 3) ready.resolve()
      try {
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
        yield { type: 'text-delta', text: 'late-model-output' }
      } finally { stops++ }
    } },
  }
  const ctx = {
    get: name => services[name],
    tools: { register() {} },
    effect(start) {
      const dispose = start()
      if (typeof dispose === 'function') cleanup.push(dispose)
    },
    webServer: { register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    } },
  }
  retained.push(new WeakRef(ctx))
  apply(ctx, { library, python: 'missing-for-lifecycle' })
  const ask = routes.get(api + '/studio').handler
  const read = routes.get(api).resource
  const timeout = setTimeout(() => ready.reject(new Error('Streams did not start')), 20000)
  const jobs = []
  try {
    for (let i = 0; i < 5; i++) {
      const data = { id: 'Sample', no: 1, messages: [{ role: 'user', content: 'Question ' + i }] }
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
        method: 'POST', url: api + '/studio?action=ask', headers: { 'content-type': 'application/json' },
      })
      const res = Object.assign(new EventEmitter(), {
        writeHead(status) { this.status = status },
        write(value) { this.output += value }, output: '',
        end() { this.writableEnded = true },
      })
      jobs.push({ req, res, done: ask(req, res) })
    }
    await ready.promise
    for (const route of ['books', 'chapter?id=Sample&no=1', 'search?id=Sample&q=needle']) {
      const response = await read(new Request('http://localhost' + api + '/' + route))
      assert.equal(response.status, 200)
      const result = await response.json()
      if (route === 'books') assert.equal(result.books.length, 1)
      else if (route.startsWith('chapter')) assert.equal(result.text, body)
      else assert.equal(result.total, 1)
    }
    if (n % 2) jobs[0].res.emit('close')
  } finally {
    clearTimeout(timeout)
    for (const dispose of cleanup.reverse()) dispose()
    await Promise.all(jobs.map(job => job.done))
    await tick()
  }
  for (const { req, res } of jobs) {
    assert.equal(res.status, 200)
    assert.equal(res.listenerCount('close'), 0)
    assert.equal(req.listenerCount('aborted'), 0)
    assert.doesNotMatch(res.output, /late-model-output/)
  }
  assert.equal(routes.size, 0)
  assert.equal(starts, stops)
}

try {
  await mkdir(path.join(dir, 'chapters'), { recursive: true })
  const toc = [{ no: 1, title: 'Sample', file: '1.md', chars: body.length }]
  await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ book: 'Sample', chapters: 1, toc }))
  await writeFile(path.join(dir, 'chapters', '1.md'), body)
  for (let n = 1; n <= count; n++) {
    await cycle(n)
    peak = Math.max(peak, process.memoryUsage.rss())
    if (n % 10 === 0 || n === count) {
      await tick()
      global.gc()
      await tick()
      global.gc()
      const { heapUsed, rss, external } = process.memoryUsage()
      const live = retained.filter(ref => ref.deref()).length
      console.log(JSON.stringify({ n, starts, stops, heapUsed, external, rss, peak, live }))
    }
  }
} finally {
  await rm(library, { recursive: true, force: true, maxRetries: 3 })
}
