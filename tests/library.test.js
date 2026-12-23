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
  return { root, library, book, upload, books, agent, seed }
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
