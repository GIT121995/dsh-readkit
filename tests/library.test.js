import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { stageUpload } from '../book-import.js'
import { retell } from '../retell.js'
import { chapterEntry, parseMarkdownParts, searchBook, detectLanguage, LimitedIndex, shelfSummary, searchBatches } from '../library-index.js'
import { apply } from '../index.js'

const text = 'Read a little every day. '.repeat(50)

async function fixture(t, services = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'readkit test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const library = path.join(root, 'my books')
  await copyFile('readkit/readkit.py', path.join(root, 'readkit.py'))
  const routes = {}, tools = {}
  apply({
    get: name => services[name],
    tools: { register(tool) { tools[tool.name] = tool } },
    effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } },
  }, { root, library, python: services.python ?? process.env.READKIT_PYTHON ?? 'python' })

  async function upload(content = text, name = 'Alpha.txt', query = '') {
    const req = Object.assign(content instanceof Readable ? content : Readable.from([Buffer.from(content)]), {
      method: 'POST', url: '/readkit/api/import?name=' + encodeURIComponent(name) + query,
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
  async function post(action, data, method = 'POST') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      method, url: '/readkit/api/' + action, headers: { 'content-type': 'application/json' },
    })
    let status, body
    await routes['/readkit/api/' + action.split('?')[0]].handler(req, {
      writeHead(n) { status = n },
      end(data) { body = JSON.parse(String(data)) },
    })
    return { status, ...body }
  }
  async function chapter() {
    const res = await routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/chapter?id=Alpha&no=1'))
    return res.json()
  }
  async function search(id) {
    const res = await routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/search?id=' + id + '&q=needle'))
    assert.equal(res.status, 200)
    return res.json()
  }
  return { root, library, book, upload, books, agent, seed, post, chapter, search, routes }
}

test('illustrated HTML keeps GET, HEAD, validation and draft boundaries', async t => {
  const { routes, book, seed } = await fixture(t)
  await seed()
  const folder = path.join(book, 'illustrated', '01-v1')
  await mkdir(folder, { recursive: true })
  const get = async (edition = '01-v1', method = 'GET') => {
    let status, headers, body
    await routes['/readkit/editions'].handler({ method,
      url: '/readkit/editions?id=Alpha&edition=' + encodeURIComponent(edition) }, {
      writeHead(code, values) { status = code; headers = values },
      end(value) { body = value },
    })
    return { status, headers, body }
  }
  assert.equal((await get('../01-v1')).status, 400)
  assert.equal((await get()).status, 404)
  const file = path.join(folder, 'meta.json')
  await writeFile(file, '{"status":"draft"}')
  await writeFile(path.join(folder, 'index.html'), '<p>山谷</p>')
  assert.equal((await get()).status, 404)
  await writeFile(file, '{"status":"ready"}')
  const response = await get()
  assert.equal(response.status, 200)
  assert.equal(String(response.body), '<p>山谷</p>')
  const head = await get('01-v1', 'HEAD')
  assert.equal(head.body, undefined)
  assert.deepEqual(head.headers, response.headers)
  await rm(path.join(folder, 'index.html'))
  assert.equal((await get()).status, 404)
})

test('a timed out import keeps its read-only DOMException and cleans up for retry', async t => {
  const { upload, library } = await fixture(t)
  const timeout = t.mock.method(AbortSignal, 'timeout', () =>
    AbortSignal.abort(new DOMException('Import timed out', 'TimeoutError')))
  const result = await upload('scan', 'Scan.pdf')
  timeout.mock.restore()
  assert.equal(result.code, 'INGEST_FAILED')
  assert.equal(result.error, 'Import timed out')
  assert.deepEqual(await readdir(path.join(library, '.readkit/imports')), [])
  assert.equal((await upload()).status, 200)
})

test('streamed uploads drain oversize bodies and clean up interrupted imports', async t => {
  const { root, library, upload, books } = await fixture(t)
  const partial = path.join(root, 'partial')
  const req = Readable.from([Buffer.from('ab'), Buffer.from('cd'), Buffer.from('ef')])
  assert.equal((await stageUpload(req, partial, 3)).code, 'TOO_LARGE')
  assert.equal(req.readableEnded, true)
  assert.equal(await readFile(partial, 'utf8'), 'ab')
  const unicode = path.join(root, 'unicode')
  const strings = Readable.from(['中', '文'])
  assert.equal((await stageUpload(strings, unicode, 3)).code, 'TOO_LARGE')
  assert.equal(strings.readableEnded, true)
  assert.equal(await readFile(unicode, 'utf8'), '中')
  const exact = path.join(root, 'exact')
  assert.equal(await stageUpload(Readable.from([Buffer.from('ab'), Buffer.from('c')]), exact, 3), undefined)
  assert.equal(await readFile(exact, 'utf8'), 'abc')
  assert.equal((await upload('')).code, 'EMPTY_FILE')
  const interrupted = Readable.from((async function* () {
    yield Buffer.from(text)
    throw new Error('closed connection')
  })())
  assert.equal((await upload(interrupted)).code, 'BAD_BODY')
  assert.deepEqual(await readdir(path.join(library, '.readkit', 'imports')), [])
  assert.deepEqual(await books(), [])
  assert.equal((await upload(Readable.from([Buffer.from(text), Buffer.from(text)]))).status, 200)
})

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

test('panel imports TXT and large Markdown without Python and searches only on demand', async t => {
  const { upload, book, chapter, search } = await fixture(t, { python: 'missing-python-for-readkit' })
  assert.equal((await upload()).status, 200)
  const first = await chapter()
  assert.ok(first.text.includes('Read a little'))
  const meta = JSON.parse(await readFile(path.join(book, '00_meta.json'), 'utf8'))
  await writeFile(path.join(book, 'chapters', meta.toc[0].file), 'needle')
  assert.equal((await search('Alpha')).total, 1)
  const result = await upload('第一章\n\n' + '正文。'.repeat(30000), 'Large.markdown')
  assert.equal(result.status, 200, result.error)
  assert.equal(result.book.id, 'Large')
  assert.equal((await upload('<body>Chapter text</body>', 'Article.xhtml')).status, 200)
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

test('legacy progress extension fields survive a newer save', async t => {
  const { seed, library, books, post } = await fixture(t)
  await seed()
  const [book] = await books()
  await post('reading', progress(book))
  const file = path.join(library, '.readkit/reading.json')
  const data = JSON.parse(await readFile(file))
  Object.values(data.books)[0].legacy = { labels: ['keep'] }
  await writeFile(file, JSON.stringify(data))
  assert.equal((await post('reading', progress((await books())[0], 200))).status, 200)
  assert.deepEqual(Object.values(JSON.parse(await readFile(file)).books)[0].legacy, { labels: ['keep'] })
})

test('broken edition progress cannot be silently replaced with a fresh record', async t => {
  const { seed, library, books, post } = await fixture(t)
  await seed()
  const [book] = await books()
  await post('reading', progress(book))
  const file = path.join(library, '.readkit/reading.json')
  const data = JSON.parse(await readFile(file))
  delete Object.values(data.books)[0].updated
  const damaged = JSON.stringify(data)
  await writeFile(file, damaged)
  assert.equal((await post('reading', progress(book, 200))).status, 500)
  assert.equal(await readFile(file, 'utf8'), damaged)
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

test('retelling versions survive edits, concurrent writes and an unavailable model', async t => {
  const { seed, post, chapter, book } = await fixture(t)
  await seed()
  const { sourceHash } = await chapter()
  assert.match(sourceHash, /^[a-f0-9]{64}$/)
  const send = data => post('retell', { id: 'Alpha', no: 1, sourceHash, ...data })
  assert.deepEqual((await send({ action: 'list' })).versions, [])
  const save = { action: 'save', base: 0, text: 'Read daily.' }
  assert.equal((await send({ ...save, text: ' ' })).status, 400)
  assert.equal((await send({ ...save, id: '../other' })).status, 400)
  assert.equal((await send({ ...save, sourceHash: 'old' })).status, 409)
  assert.equal((await send({ ...save, action: 'check' })).status, 503)
  assert.equal((await send(save)).versions.length, 1)
  assert.equal((await send({ ...save, base: 1 })).versions.length, 1)
  const responses = await Promise.all(['A', 'B'].map(text => send({ ...save, base: 1, text })))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const list = await send({ action: 'list' })
  assert.equal(list.versions.length, 2)
  assert.equal(list.versions[0].text, save.text)
  const file = path.join(book, '.readkit', 'retell', '1-' + sourceHash + '.json')
  await writeFile(file, '{broken')
  assert.equal((await send(save)).status, 500)
  assert.equal(await readFile(file, 'utf8'), '{broken')
  assert.equal(await readFile(path.join(book, 'notes/01.md'), 'utf8'), 'my notes')
})

test('retelling checks require matching original passages and never save model output', async t => {
  let calls = 0
  const good = { paragraph: 1, quote: 'Read a little', comment: 'How often?' }
  const bad = { ...good, quote: 'invented' }
  const { seed, post, chapter } = await fixture(t, {
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'test' }) },
    llm: { async *stream() {
      calls++
      yield { type: 'text-delta', text: JSON.stringify(calls === 1
        ? [bad, good, { ...good, paragraph: 42 }] : [bad]) }
    } },
  })
  await seed()
  const data = { id: 'Alpha', no: 1, sourceHash: (await chapter()).sourceHash, text: 'Practice.', action: 'check' }
  assert.deepEqual((await post('retell', data)).feedback, [good])
  assert.equal((await post('retell', data)).status, 502)
  assert.deepEqual((await post('retell', { ...data, action: 'list' })).versions, [])
  assert.equal(calls, 2)
})

test('long chapters flag partial checks and reject quotes outside the excerpt', async () => {
  const load = async () => ({ blocks: ['Start ' + 'a'.repeat(24000) + ' end'], sourceHash: 'x' })
  const data = { action: 'check', sourceHash: 'x', no: 1, text: 'A summary' }
  const result = await retell('library', 'book', data, load, async ({ messages }) => {
    const input = JSON.parse(messages[0].content)
    assert.equal(input.passages[0].source.length, 24000)
    return JSON.stringify(['Start', 'end'].map(quote => ({ paragraph: 1, quote, comment: 'Why?' })))
  })
  assert.equal(result.partial, true)
  assert.deepEqual(result.feedback.map(f => f.quote), ['Start'])
})

test('index evicts by recency and byte budget, and rejects changed stamps', () => {
  const cache = new LimitedIndex(2, 600)
  const put = (name, size = 10) => cache.put(name, '1', name, size)
  put('A'); put('B')
  assert.equal(cache.get('A', '1'), 'A')
  put('C')
  assert.equal(cache.get('B', '1'), undefined)
  assert.equal(cache.get('A', '1'), 'A')
  put('D', 400)
  assert.equal(cache.get('A', '1'), undefined)
  assert.equal(cache.get('D', '1'), 'D')
  assert.equal(cache.get('D', '2'), undefined)
  put('E', 601)
  assert.equal(cache.get('E', '1'), undefined)
})

test('warm shelf reuses identities but tracks draft edits, new notes and replaced metadata', async t => {
  const { upload, book, books } = await fixture(t)
  await upload()
  let calls = 0
  const identify = () => { calls++; return { readingKey: 'key', edition: 'version' } }
  await shelfSummary(book, identify)
  await shelfSummary(book, identify)
  assert.equal(calls, 1)
  const notes = path.join(book, 'notes')
  await mkdir(notes)
  const draft = path.join(notes, '01_讲稿_测试.md')
  await writeFile(draft, '## 3 分钟版')
  assert.equal((await books())[0].done, 0)
  await writeFile(draft, '## 3 分钟版' + '文'.repeat(51))
  assert.equal((await books())[0].done, 1)
  await rm(draft)
  assert.equal((await books())[0].done, 0)
  await writeFile(path.join(notes, '01.md'), 'note')
  assert.equal((await books())[0].done, 1)
  const file = path.join(book, '00_meta.json')
  const meta = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...meta, book: 'New title' }))
  assert.equal((await books())[0].title, 'New title')
  await writeFile(file, '{')
  assert.deepEqual(await books(), [])
})

test('unchanged chapters retain their line index across a single edit', async t => {
  const { upload, book } = await fixture(t)
  await upload([1,2,3].map(i => '# Chapter ' + i + '\n\n' + 'body '.repeat(300)).join('\n\n'))
  const first = async () => {
    const chapters = []
    for await (const batch of searchBatches(book)) chapters.push(...batch)
    return chapters
  }
  const before = await first()
  const meta = JSON.parse(await readFile(path.join(book, '00_meta.json'), 'utf8'))
  await writeFile(path.join(book, 'chapters', meta.toc[0].file), 'updated')
  const after = await first()
  assert.notEqual(before[0].lineStarts, after[0].lineStarts)
  assert.equal(before[1].lineStarts, after[1].lineStarts)
})

test('editing only chapter text invalidates search and restores missing chapters', async t => {
  const { seed, book, search } = await fixture(t)
  await seed()
  const [file] = await readdir(path.join(book, 'chapters'))
  const chapter = path.join(book, 'chapters', file)
  await writeFile(chapter, 'needle old')
  assert.equal((await search('Alpha')).total, 1)
  await writeFile(chapter, 'absent now')
  assert.equal((await search('Alpha')).total, 0)
  await rm(chapter)
  assert.equal((await search('Alpha')).total, 0)
  await writeFile(chapter, 'needle needle')
  assert.equal((await search('Alpha')).total, 2)
})

test('rapid equal-size chapter rewrites always return the latest text', async t => {
  const { seed, book } = await fixture(t)
  await seed()
  const [file] = await readdir(path.join(book, 'chapters'))
  for (let i = 0; i < 40; i++) {
    const expected = 'revision ' + String(i).padStart(2, '0')
    await writeFile(path.join(book, 'chapters', file), expected)
    const rows = []
    for await (const batch of searchBatches(book)) rows.push(...batch)
    assert.equal(rows[0].text, expected)
  }
})

test('search has a bounded LRU, preserves order and reloads oversized books', async t => {
  const { library, search } = await fixture(t)
  const chapterFile = id => path.join(library, id, 'chapters', '1.md')
  const toc = Array.from({ length: 10 }, (_, i) => ({ no: i + 1, file: (i + 1) + '.md' }))
  for (const id of ['A', 'B', 'C', 'D', 'Large', 'Medium1', 'Medium2']) {
    const dir = path.join(library, id)
    await mkdir(path.join(dir, 'chapters'), { recursive: true })
    await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ toc }))
    for (const c of toc) {
      const prefix = id === 'Large' ? '文'.repeat(430000) : id.startsWith('Medium') ? 'x'.repeat(220000) : id
      await writeFile(path.join(dir, 'chapters', c.file), prefix + '\nNeedle')
    }
  }
  for (const id of ['A', 'B', 'C', 'A', 'D']) {
    const found = await search(id)
    assert.deepEqual(found.results.map(r => r.no), toc.map(c => c.no))
    assert.equal(found.results[0].line, 2)
  }
  // Cached and evicted books must both reflect edits without metadata changes.
  for (const id of ['A', 'B']) await writeFile(chapterFile(id), 'changed')
  assert.equal((await search('A')).total, 9)
  assert.equal((await search('B')).total, 9)
  assert.equal((await search('Large')).total, 10)
  await writeFile(chapterFile('Large'), 'changed')
  assert.equal((await search('Large')).total, 9)
  // Two individually cacheable books exceed the combined byte budget.
  for (const id of ['Medium1', 'Medium2']) {
    assert.equal((await search(id)).total, 10)
    await writeFile(chapterFile(id), 'changed')
  }
  assert.equal((await search('Medium2')).total, 9)
  assert.equal((await search('Medium1')).total, 9)
})

test('learning generation rejects changed source before writing cache', async t => {
  let book
  const f = await fixture(t, {
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock' }) },
    llm: { async *stream({ messages }) {
      const results = JSON.parse(messages[0].content[0].text)
      const [file] = await readdir(path.join(book, 'chapters'))
      await writeFile(path.join(book, 'chapters', file), 'Updated source.')
      yield { type: 'text-delta', text: JSON.stringify({ results }) }
    } },
  })
  book = f.book
  await f.seed()
  const data = await f.post('learning?action=generate', { id: 'Alpha', no: 1, mode: 'annotate' })
  assert.equal(data.status, 409, JSON.stringify(data))
  await assert.rejects(readFile(path.join(f.library, '.readkit', 'learning-cache.json')), { code: 'ENOENT' })
})

test('concurrent bookmarks keep both books and support prototype-like book names', async t => {
  const { seed, upload, post, library } = await fixture(t)
  await seed()
  assert.equal((await upload(text, 'Beta.txt')).status, 200)
  const { cp } = await import('node:fs/promises')
  await cp(path.join(library, 'Alpha'), path.join(library, '__proto__'), { recursive: true })
  const ids = ['Alpha', 'Beta', '__proto__']
  const results = await Promise.all(ids.map(id => post('bookmarks', { id, no: 1, offset: 5 })))
  assert.deepEqual(results.map(r => r.status), [200, 200, 200])
  const file = path.join(library, '.readkit/bookmarks.json')
  const data = JSON.parse(await readFile(file, 'utf8'))
  for (const id of ids) assert.equal(data[id]?.[0]?.offset, 5, id)
  assert.equal((await post('remove?id=Beta', {})).status, 200)
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))).sort(), ['Alpha', '__proto__'])
})

test('broken bookmarks cannot be silently overwritten or trigger partial book removal', async t => {
  const { seed, post, library, chapter } = await fixture(t)
  await seed()
  const file = path.join(library, '.readkit/bookmarks.json')
  for (const raw of ['{"Alpha":', '[]', '{"Alpha":[null]}']) {
    await writeFile(file, raw)
    assert.equal((await post('bookmarks', { id: 'Alpha', no: 1 })).status, 500)
    assert.equal((await post('remove?id=Alpha', {})).status, 500)
    assert.equal(await readFile(file, 'utf8'), raw)
    assert.ok((await chapter()).text)
  }
})

test('a vocabulary write cannot discard malformed or newer review records', async t => {
  const { seed, post, library } = await fixture(t)
  await seed()
  const file = path.join(library, '.readkit/learning.json')
  for (const raw of ['{"schemaVersion":1,"words":[{"reps":21}]}', '{"schemaVersion":2,"words":[]}']) {
    await writeFile(file, raw)
    const response = await post('learning?action=vocab', { en: 'river', zh: '河流' })
    assert.equal(response.status, 500)
    assert.equal(await readFile(file, 'utf8'), raw)
  }
})

test('language classification retains exact CJK, latin and kana thresholds', () => {
  assert.equal(detectLanguage('あ'.repeat(9) + '河'.repeat(4096) + 'あ'), 'other')
  assert.equal(detectLanguage('a山'.repeat(2048)), 'zh')
  assert.equal(detectLanguage('a山'.repeat(2048) + 'a'), 'other')
  assert.equal(detectLanguage('A'.repeat(4096)), 'other')
  for (const n of [19, 20, 21, 40000]) {
    for (const m of [0, 20, 21]) {
      for (const k of [9, 10]) {
        const sample = '😀123' + '一'.repeat(n) + 'A'.repeat(m) + 'あ'.repeat(k)
        assert.equal(detectLanguage(sample), n >= 20 && n >= m && k < 10 ? 'zh' : 'other')
      }
    }
  }
})

test('chapter and search revalidate shared TOC after replacement and corruption', async t => {
  const { book, upload, chapter, search } = await fixture(t)
  await upload('needle original')
  const file = path.join(book, '00_meta.json')
  const meta = JSON.parse(await readFile(file))
  assert.ok((await chapter()).text.includes('original'))
  assert.equal((await search('Alpha')).total, 1)
  await writeFile(path.join(book, 'chapters', 'second.md'), 'needle changed\nneedle')
  meta.toc[0] = { ...meta.toc[0], file: 'second.md', title: 'Replacement' }
  await writeFile(file, JSON.stringify(meta))
  const found = await search('Alpha')
  assert.equal(found.total, 2)
  assert.equal(found.results[1].line, 2)
  assert.equal((await chapter()).title, 'Replacement')
  await writeFile(file, '{')
  assert.equal((await chapter()).text, undefined)
  await writeFile(file, JSON.stringify({ ...meta, extension: 'a'.repeat(70000) }))
  assert.equal((await chapter()).text, 'needle changed\nneedle')
})

test('a caller cannot rewrite cached directory rows and book details keep extensions', async t => {
  const { book, seed, chapter } = await fixture(t)
  await seed()
  const file = path.join(book, '00_meta.json')
  const meta = JSON.parse(await readFile(file))
  meta.toc[0].extension = { custom: 'preserve' }
  await writeFile(file, JSON.stringify(meta))
  const entry = await chapterEntry(book, 1)
  entry.file = 'missing.md'
  assert.equal((await chapterEntry(book, 1)).file, meta.toc[0].file)
  assert.ok((await chapter()).text)
  const { readBook } = await import('../library-index.js')
  const details = await readBook(path.dirname(book), path.basename(book))
  assert.deepEqual(details.toc[0].extension, meta.toc[0].extension)
})

test('markdown splitting preserves heading, blank lines, BOM and Windows separators', () => {
  assert.deepEqual(parseMarkdownParts('\ufeff# 标题\r\n\r\nA\r\nB\r \rC'), { title: '标题', blocks: ['A\nB', 'C'] })
  assert.deepEqual(parseMarkdownParts('# Heading'), { title: 'Heading', blocks: [] })
  assert.deepEqual(parseMarkdownParts('A\nB\n\nC'), { title: null, blocks: ['A\nB', 'C'] })
  assert.deepEqual(parseMarkdownParts(' \n '), { title: null, blocks: [] })
})

test('bounded search keeps exact total after the last returned hit across batches', async t => {
  const { book } = await fixture(t)
  await mkdir(path.join(book, 'chapters'), { recursive: true })
  const toc = Array.from({ length: 9 }, (_, i) => ({ no: i+1, file: i+'.md', title: 'A' }))
  await writeFile(path.join(book, '00_meta.json'), JSON.stringify({ toc }))
  for (const c of toc) await writeFile(path.join(book, 'chapters', c.file), '😀\nA.a.A.')
  for (const limit of [1, 3, 4, 24, 27, 28]) {
    const data = await searchBook(book, 'a.', limit)
    assert.equal(data.total, 27)
    assert.equal(data.truncated, limit < 27)
    assert.equal(data.results.length, Math.min(limit, 27))
    assert.equal(data.results[0].offset, 3)
    assert.ok(data.results.every(r => r.line === 2))
  }
})

test('ideograph search counts non-overlapping matches after the snippet limit', async t => {
  const { book } = await fixture(t)
  await mkdir(path.join(book, 'chapters'), { recursive: true })
  const toc = [1, 2].map(no => ({ no, file: no + '.md', title: '山' }))
  await writeFile(path.join(book, '00_meta.json'), JSON.stringify({ toc }))
  for (const c of toc) await writeFile(path.join(book, 'chapters', c.file), '山'.repeat(20001))
  for (const limit of [1, 10000, 10001]) {
    const data = await searchBook(book, '山山', limit)
    assert.equal(data.total, 20000)
    assert.equal(data.results.length, limit)
    assert.equal(data.results.at(-1).offset, (limit - 1) % 10000 * 2)
  }
})

test('dense single-ideograph counts include the switch point and later sparse text', async t => {
  const { book, seed } = await fixture(t)
  await seed()
  const { toc } = JSON.parse(await readFile(path.join(book, '00_meta.json')))
  const file = path.join(book, 'chapters', toc[0].file)
  for (const count of [31, 32, 33, 10000]) {
    const text = '😀山\n' + '山'.repeat(count) + '河'.repeat(10000) + '山'
    await writeFile(file, text)
    const result = await searchBook(book, '山', 1)
    assert.equal(result.total, count + 2)
    assert.equal(result.results[0].offset, 2)
    assert.equal(result.truncated, true)
  }
})

test('panel reuses current translations offline and publishes guarded replacements without Python', async t => {
  let calls = 0
  const { book, seed, chapter, post } = await fixture(t, {
    python: 'missing-python-for-readkit',
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'local' }) },
    llm: { async *stream() { calls++; yield { type: 'text-delta', text: JSON.stringify({ titleZh: '新译文', translations: ['新正文'] }) } } },
  })
  await seed()
  const source = await chapter()
  const dir = path.join(book, 'translations', 'zh')
  await mkdir(dir, { recursive: true })
  const { toc } = JSON.parse(await readFile(path.join(book, '00_meta.json')))
  const file = toc[0].file
  await writeFile(path.join(dir, file), '# 译文\n\n正文')
  const manifest = path.join(dir, '00_translation.json')
  const raw = JSON.stringify({ chapters: { 1: {
    file, status: 'ready', blocks: 1, sourceHash: source.sourceHash, titleZh: '译文',
  } } })
  await writeFile(manifest, raw)
  async function run(force) {
    const { jobId } = await post('studio?action=translate', { id: 'Alpha', no: 1, force })
    assert.ok(jobId)
    for (let i = 0; i < 200; i++) {
      const { job } = await post('studio?action=job&id=' + jobId, {}, 'GET')
      if (job.status !== 'running') return job
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.fail('translation timed out')
  }
  const reused = await run(false)
  assert.equal(reused.status, 'done', reused.error)
  assert.equal(reused.result.titleZh, '译文')
  assert.equal(calls, 0)
  const replaced = await run(true)
  assert.equal(replaced.status, 'done', replaced.error)
  assert.equal(calls, 1)
  assert.match(await readFile(path.join(dir, file), 'utf8'), /新正文/)
  const ready = await readFile(manifest, 'utf8')
  await mkdir(path.join(dir, '.publish-v1'))
  assert.equal((await run(false)).status, 'error')
  assert.equal(calls, 1)
  assert.equal(await readFile(manifest, 'utf8'), ready)
})

test('async PDF keeps a recoverable ticket without Python and isolates task paths', async t => {
  const { upload, post, routes, library, books } = await fixture(t, { python: 'readkit-missing-python' })
  const get = tail => routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/' + tail))
  const result = await upload('invalid', 'Scan.pdf', '&async=1')
  assert.equal(result.status, 202)
  const { id } = result.job
  const job = 'import?scan=' + id + '&action='
  const dir = path.join(library, '.readkit', 'imports', id)
  async function failed() {
    for (let i = 0; i < 400; i++) {
      const [state] = (await (await get('scans')).json()).jobs
      if (state.state === 'failed') return
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.fail(JSON.stringify((await (await get('scans')).json()).jobs))
  }
  await failed()
  assert.deepEqual(await books(), [])
  assert.equal((await post('import?scan=../..&action=clear', {})).status, 409)
  assert.equal((await get('scan?id=' + id + '&page=0')).ok, false)
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await post(job + 'retry', {})).status, 200)
    await Promise.all(Array.from({ length: 8 }, () => get('scans')))
    await failed()
  }
  assert.equal(await readFile(path.join(dir, 'Scan.pdf'), 'utf8'), 'invalid')
  assert.equal((await post(job + 'clear', {})).status, 200)
  assert.deepEqual((await (await get('scans')).json()).jobs, [])
  assert.equal((await upload(text, 'Alpha.txt', '&async=1')).status, 200)
})

test('an interrupted legacy queue still serves its preview and never reimports a published receipt', async t => {
  const { library, routes, post } = await fixture(t, { python: 'readkit-missing-python' })
  const id = 'job-old123'
  const dir = path.join(library, '.readkit', 'imports', id)
  const name = 'Legacy.pdf'
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, name), 'test upload')
  await writeFile(path.join(dir, 'scan.json'), JSON.stringify({ id, name, created: 1 }))
  await writeFile(path.join(dir, 'queued.json'), JSON.stringify({ total: 3, done: 0, stage: 'queued' }))
  await writeFile(path.join(dir, 'queued.png'), 'old preview')
  const get = tail => routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/' + tail))
  const job = async () => (await (await get('scans')).json()).jobs[0]
  assert.equal((await job()).state, 'interrupted')
  assert.equal(await (await get('scan?id=' + id + '&page=1')).text(), 'old preview')
  const published = path.join(library, 'Legacy')
  await mkdir(published)
  await writeFile(path.join(dir, 'publish.json'), JSON.stringify('Legacy'))
  const meta = path.join(published, '00_meta.json')
  await writeFile(meta, JSON.stringify({ source: 'another file' }))
  assert.equal((await job()).state, 'interrupted')
  await writeFile(meta, JSON.stringify({ source: path.join(dir, name) }))
  assert.equal((await job()).state, 'ready')
  assert.equal((await post('import?scan=' + id + '&action=retry', {})).status, 409)
  assert.equal((await post('import?scan=' + id + '&action=clear', {})).status, 200)
  assert.deepEqual(await readdir(path.dirname(dir)), [])
  assert.deepEqual(await readdir(published), ['00_meta.json'])
})

test('legacy vocabulary keeps its identity, review history and unknown fields across FSRS updates', async t => {
  const { post, library } = await fixture(t, { python: 'readkit-no-python' })
  const folder = path.join(library, '.readkit')
  const file = path.join(folder, 'learning.json')
  await mkdir(folder, { recursive: true })
  const row = { id: 'saved-id', en: 'River', zh: '河流', custom: ['retained'], createdAt: '2000-01-01' }
  const original = JSON.stringify({ words: [row], extra: 17 })
  await writeFile(file, original)
  const due = await post('learning?action=review', {}, 'GET')
  assert.equal(due.status, 200)
  assert.equal(due.cards.length, 1)
  assert.deepEqual(due.cards[0].preview, { 1: '10 分钟', 2: '1 天', 3: '4 天', 4: '14 天' })
  assert.equal((await post('learning?action=review', { id: row.id, grade: '1' })).status, 400)
  const duplicate = await post('learning?action=vocab', { en: 'river', zh: '另一个释义' })
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(duplicate.item, row)
  assert.equal(await readFile(file, 'utf8'), original)
  const first = await post('learning?action=review', { id: row.id, grade: 1 })
  assert.equal(first.item.s, .487)
  assert.equal(first.item.lapses, 1)
  assert.equal(Date.parse(first.item.dueAt) - Date.parse(first.item.lastReview), 600000)
  const updates = await Promise.all([2, 3, 4].map(grade => post('learning?action=review', { id: row.id, grade })))
  assert.ok(updates.every(r => r.status === 200))
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.extra, 17)
  assert.equal(saved.words.length, 1)
  assert.deepEqual(saved.words[0].custom, row.custom)
  assert.equal(saved.words[0].reps, 4)
  assert.equal(saved.words[0].lapses, 1)
  assert.equal(saved.words[0].id, row.id)
  assert.equal((await post('learning?action=review', {}, 'GET')).cards.length, 0)
})

test('typed dictionary handles fenced results, keeps language caches apart and coalesces duplicates', async t => {
  let calls = 0
  const { post } = await fixture(t, {
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock' }) },
    llm: { async *stream() {
      const value = ++calls
      await new Promise(resolve => setTimeout(resolve, 80))
      yield { type: 'text-delta', text: '\x60\x60\x60json\n' + JSON.stringify({ meaning_zh: 'meaning ' + value }) + '\n\x60\x60\x60' }
    } },
  })
  const lookup = lang => post('learning?action=lookup&lang=' + lang, { word: 'river', sentence: 'By the river.' })
  const results = await Promise.all([lookup('zh'), lookup('zh')])
  assert.equal(calls, 1)
  assert.ok(results.every(r => r.entry.meaning_zh === 'meaning 1'))
  assert.equal((await lookup('en')).entry.meaning_zh, 'meaning 2')
  assert.equal((await lookup('zh')).cached, true)
  assert.equal((await lookup('en')).cached, true)
  assert.equal(calls, 2)
})
