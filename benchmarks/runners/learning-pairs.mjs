// Run against an exported baseline. Feed both hosts the same old cards and
// model-free dictionary cache. The fixed clock keeps FSRS intervals comparable.
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { apply } from '../../index.js'

assert.ok(process.argv[2], 'Pass the extracted baseline directory')
const { apply: baseline } = await import(pathToFileURL(path.resolve(process.argv[2], 'index.js')))
assert.notEqual(baseline, apply)
const root = await mkdtemp(path.join(tmpdir(), 'readkit-learning-'))
const originalNow = Date.now
const clock = Date.parse('2026-03-14T15:00:00Z')
const saved = { schemaVersion: 1, words: [
  { en: 'River', id: 'r', zh: '河流', sentence: 'River, "the one"', mnemonic: '<R&V>',
    createdAt: '2024-03-14T15:00:00Z', other: 'keep' },
  { en: 'Valley', id: 'v', zh: '山谷', s: 3.5, d: 5.3, lastReview: '2026-02-01T15:00:00Z',
    dueAt: '2026-02-03T15:00:00Z', state: 'review', reps: 3, lapses: 1 },
] }
const cache = { schemaVersion: 1, lookups: {
  river: { word: 'river', meaning_zh: '河流' },
  'river|en': { word: 'river', meaning_zh: 'flowing water' },
}, generated: {}, tts: {} }

async function capture(register, variant) {
  const tools = [], routes = {}, skills = []
  const library = path.join(root, variant)
  const folder = path.join(library, '.readkit')
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, 'learning.json'), JSON.stringify(saved))
  await writeFile(path.join(folder, 'learning-cache.json'), JSON.stringify(cache))
  register({
    tools: { register(tool) { tools.push(JSON.parse(JSON.stringify(tool))) } },
    webServer: { register(route) { routes[route.path] = route } },
    effect(fn) { fn() },
    skills: { register(s) { skills.push([s.name, s.content]) } },
  }, { library, python: 'readkit-no-python' })
  const calls = []
  async function call(query, body, status = 200) {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      method: body ? 'POST' : 'GET', url: '/readkit/api/learning?action=' + query,
      headers: { 'content-type': 'application/json' },
    })
    const response = {}
    await routes['/readkit/api/learning'].handler(req, {
      writeHead(code, headers) { Object.assign(response, { code, headers }) },
      end(bytes) { response.bytes = String(bytes) },
    })
    assert.equal(response.code, status, query + ' ' + response.bytes)
    calls.push(response)
  }
  Date.now = () => clock
  for (const lang of ['zh', 'en']) {
    await call('config&lang=' + lang)
    await call('lookup&lang=' + lang, { word: 'river' })
    await call('lookup&lang=' + lang, { word: '' }, 400)
    await call('review&lang=' + lang, { id: 'missing', grade: 3 }, 404)
    await call('bad&lang=' + lang, null, 400)
  }
  await call('vocab')
  await call('vocab', { en: 'river', zh: '重复' })
  await call('review')
  await call('export&format=csv')
  await call('export&format=anki')
  for (let i = 0; i < 32; i++) {
    Date.now = () => clock + i * 86400000
    for (const id of ['r', 'v']) await call('review', { id, grade: i % 4 + 1 })
    await call('review')
  }
  await call('vocab')
  return { tools, skills, routes: Object.keys(routes), calls, stored: await readFile(path.join(folder, 'learning.json')) }
}

try {
  const old = await capture(baseline, 'before')
  const current = await capture(apply, 'after')
  assert.deepEqual(current, old)
  console.log(JSON.stringify({ tools: old.tools.length, routes: old.routes.length,
    skills: old.skills.length, responses: old.calls.length, reviews: 64, disk: 'identical' }))
} finally {
  Date.now = originalNow
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
