// Stop a large native import after staging has started, with a second
// import waiting for the same destination. Reopen against the same library.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { apply } from '../../index.js'

const root = await mkdtemp(path.join(tmpdir(), 'rk-cancel-'))
const library = path.join(root, 'library')
const file = path.join(root, 'Valley.md')
const staging = path.join(library, '.readkit', 'imports')
const original = path.join(library, 'Valley', 'reader-note.md')
function mount() {
  const dispose = [], tools = {}
  apply({
    effect(start) {
      const end = start()
      if (typeof end === 'function') dispose.push(end)
    },
    webServer: { register() {} },
    tools: { register(tool) { tools[tool.name] = tool } },
  }, { library, python: 'disabled-for-cancellation' })
  return {
    importBook: () => tools.readkit.execute({ action: 'ingest', file }),
    unload: () => dispose.splice(0).reverse().forEach(fn => fn()),
  }
}

async function pendingCount() {
  const jobs = await readdir(staging)
  if (jobs.length !== 2) return 0
  for (const job of jobs) {
    try {
      const files = await readdir(path.join(staging, job, 'book', 'chapters'))
      if (files.length) return files.length
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return 0
}

try {
  const chapters = 512
  const body = '山谷中有一条小溪。'.repeat(1000)
  const data = Array.from({ length: chapters }, (_, n) => '# Chapter ' + (n+1) + '\n\n' + body).join('\n\n')
  await mkdir(staging, { recursive: true })
  await mkdir(path.dirname(original))
  await writeFile(original, 'keep')
  await writeFile(file, data)
  const first = mount()
  const pending = Promise.allSettled([first.importBook(), first.importBook()])
  let staged = 0
  try {
    const until = performance.now() + 60000
    while (performance.now() < until && !(staged = await pendingCount())) await wait(5)
  } finally {
    first.unload()
  }
  const results = await pending
  assert.ok(staged > 0 && staged < chapters, 'Did not observe a partial chapter set')
  for (const result of results) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason.name, 'AbortError')
  }
  assert.deepEqual(await readdir(staging), [])
  assert.deepEqual((await readdir(library)).sort(), ['.readkit', 'Valley'])
  const next = mount()
  try {
    await next.importBook()
    const book = path.join(library, 'Valley (2)')
    const meta = JSON.parse(await readFile(path.join(book, '00_meta.json')))
    assert.equal(meta.chapters, chapters)
    assert.equal((await readdir(path.join(book, 'chapters'))).length, chapters)
    assert.equal(await readFile(original, 'utf8'), 'keep')
    assert.deepEqual(await readdir(staging), [])
    console.log(JSON.stringify({ bytes: Buffer.byteLength(data), staged, cancelled: results.length, chapters }))
  } finally {
    next.unload()
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
