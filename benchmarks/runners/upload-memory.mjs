// Invoke once per checkout in a fresh Node process. Measure staging only.
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const root = path.resolve(process.argv[2] ?? '.')
const { apply } = await import(pathToFileURL(path.join(root, 'index.js')))
const library = await mkdtemp(path.join(tmpdir(), 'rk-upload-'))
try {
  const routes = {}
  apply({
    get() {}, tools: { register() {} }, effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } },
  }, { root, library, python: path.join(library, 'missing-python') })
  let count = 0
  async function* generate() {
    for (; count < 768; count++) yield Buffer.alloc(65536, 97)
  }
  const req = Object.assign(Readable.from(generate()), {
    method: 'POST', url: '/readkit/api/import?name=Fixture.fb2',
    headers: { 'content-type': 'application/octet-stream' },
  })
  // Deliberately stop at the Python adapter, before parsing the synthetic file.
  let code
  const before = process.memoryUsage().rss
  await routes['/readkit/api/import'].handler(req, {
    writeHead() {}, end(data) { code = JSON.parse(String(data)).code },
  })
  assert.equal(count, 768)
  assert.equal(code, 'INGEST_FAILED')
  assert.deepEqual(await readdir(path.join(library, '.readkit', 'imports')), [])
  console.log(JSON.stringify({ root, sizeMiB: 48, beforeMiB: before / 2**20,
    peakMiB: process.resourceUsage().maxRSS / 1024 }))
} finally {
  await rm(library, { recursive: true, force: true })
}
