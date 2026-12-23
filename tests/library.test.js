import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'

const text = 'Read a little every day. '.repeat(50)

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'readkit test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const library = path.join(root, 'my books')
  await copyFile('readkit/readkit.py', path.join(root, 'readkit.py'))
  const routes = {}, tools = {}
  apply({
    tools: { register(tool) { tools[tool.name] = tool } },
    effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } },
  }, { root, library, python: process.env.READKIT_PYTHON || 'python' })

  async function upload(content = text, name = 'Alpha.txt') {
    const req = Object.assign(Readable.from([Buffer.from(content)]), {
      method: 'POST', url: '/readkit/api/import?name=' + encodeURIComponent(name),
      headers: { 'content-type': 'application/octet-stream' },
    })
    let status, body
    await routes['/readkit/api/import'].handler(req, {
      writeHead(n) { status = n },
      end(data) { body = JSON.parse(String(data)) },
    })
    return { status, ...body }
  }
  async function books() {
    const res = await routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/books'))
    return (await res.json()).books
  }
  async function agent(content = text) {
    const file = path.join(root, 'Alpha.txt')
    await writeFile(file, content)
    return tools.readkit.execute({ action: 'ingest', file })
  }
  const book = path.join(library, 'Alpha')
  async function seed() {
    const res = await upload()
    assert.equal(res.status, 200, res.error)
    await mkdir(path.join(book, 'notes'))
    await writeFile(path.join(book, 'notes/01.md'), 'my notes')
  }
  async function post(action, data) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      method: 'POST', url: '/readkit/api/' + action, headers: { 'content-type': 'application/json' },
    })
    let status, body
    await routes['/readkit/api/' + action.split('?')[0]].handler(req, {
      writeHead(n) { status = n },
      end(data) { body = JSON.parse(String(data)) },
    })
    return { status, ...body }
  }
  return { root, library, book, upload, books, agent, seed, post }
}

test('failed same-name upload preserves all existing book files', async t => {
  const { seed, book, upload } = await fixture(t)
  await seed()
  const snapshot = async () => Promise.all((await readdir(book, { recursive: true, withFileTypes: true }))
    .filter(f => f.isFile()).map(f => readFile(path.join(f.parentPath, f.name), 'utf8')))
  const before = await snapshot()
  const res = await upload('  \n  ')
  assert.equal(res.code, 'NO_TEXT')
  assert.deepEqual(await snapshot(), before)
})

test('agent imports into configured library', async t => {
  const { agent, books } = await fixture(t)
  await agent()
  assert.deepEqual((await books()).map(b => b.id), ['Alpha'])
})

test('obsolete notes are excluded from progress', async t => {
  const { seed, book, books } = await fixture(t)
  await seed()
  await writeFile(path.join(book, 'notes/02.md'), 'old chapter')
  const [item] = await books()
  assert.equal(item.chapters, 1)
  assert.equal(item.done, 1)
})

test('simultaneous uploads keep separate versions and notes', async t => {
  const { seed, book, books, upload } = await fixture(t)
  await seed()
  const results = await Promise.all(['one', 'two'].map(s => upload(text + s)))
  assert.deepEqual(results.map(r => r.book?.id).sort(), ['Alpha (2)', 'Alpha (3)'])
  for (const r of results) assert.ok(r.book.warnings.includes('KEPT_BOTH'))
  assert.deepEqual((await books()).map(b => b.done), [1, 0, 0])
  assert.equal(await readFile(path.join(book, 'notes/01.md'), 'utf8'), 'my notes')
})

test('blank first import leaves no book', async t => {
  const { upload, books } = await fixture(t)
  assert.equal((await upload('   ')).code, 'NO_TEXT')
  assert.deepEqual(await books(), [])
})

test('reading keys are stable across note edits and isolated by library and edition', async t => {
  const a = await fixture(t)
  const b = await fixture(t)
  await a.seed()
  await b.seed()
  const [first] = await a.books()
  assert.match(first.readingKey, /^[0-9a-f]{64}$/)
  assert.notEqual(first.readingKey, (await b.books())[0].readingKey)
  await writeFile(path.join(a.book, 'notes/01.md'), 'updated notes')
  assert.equal(first.readingKey, (await a.books())[0].readingKey)
  await a.upload(text)
  const versions = await a.books()
  assert.equal(new Set(versions.map(book => book.readingKey)).size, 2)
})

function progress(book, updated = 100) {
  return {
    id: book.id, readingKey: book.readingKey, base: book.reading?.updated ?? 0,
    state: { updated, last: 1, completed: [1], mode: 'parallel', level: 'B2', ratio: 15,
      positions: { 1: { mode: 'original', ratio: 0.42, block: 3, gap: 1, fraction: 0 } } },
  }
}

test('reading progress follows a copied library, never its former path', async t => {
  const a = await fixture(t)
  const b = await fixture(t)
  await a.seed()
  const [before] = await a.books()
  const data = progress(before)
  assert.equal((await a.post('reading', data)).status, 200)
  const { cp } = await import('node:fs/promises')
  await cp(a.library, b.library, { recursive: true })
  const [restored] = await b.books()
  assert.notEqual(before.readingKey, restored.readingKey)
  assert.deepEqual(restored.reading, { ...data.state, title: restored.reading.title })
  assert.equal((await b.post('reading', data)).status, 409)
  assert.equal((await b.post('reading', progress(restored, 200))).status, 200)
  assert.equal((await a.books())[0].reading.updated, 100)
})

test('simultaneous writes preserve both books and reject a stale window', async t => {
  const { seed, books, upload, post } = await fixture(t)
  await seed()
  await upload(text, 'Beta.txt')
  const [a, b] = await books()
  const responses = await Promise.all([a, b, a].map(item => post('reading', progress(item))))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 409])
  assert.deepEqual((await books()).map(b => b.reading.last), [1, 1])
})

test('corrupt reading file is preserved, and original books remain readable', async t => {
  const { seed, library, books, post } = await fixture(t)
  await seed()
  const file = path.join(library, '.readkit/reading.json')
  await writeFile(file, '{"incomplete":')
  const [book] = await books()
  assert.equal(book.id, 'Alpha')
  assert.equal((await post('reading', progress(book))).status, 500)
  assert.equal(await readFile(file, 'utf8'), '{"incomplete":')
})

test('invalid progress is rejected and removing a book clears only its state', async t => {
  const { seed, books, post, library, upload } = await fixture(t)
  await seed()
  await upload(text, 'Beta.txt')
  const [a, b] = await books()
  const invalid = progress(a)
  invalid.state.completed = [99]
  assert.equal((await post('reading', invalid)).status, 400)
  for (const item of [a, b]) assert.equal((await post('reading', progress(item))).status, 200)
  assert.equal((await post('remove?id=Alpha', {})).status, 200)
  const store = JSON.parse(await readFile(path.join(library, '.readkit/reading.json'), 'utf8'))
  assert.equal(Object.keys(store.books).length, 1)
  assert.equal((await books())[0].reading.updated, 100)
  assert.equal((await post('reading', progress(a))).status, 404)
})
