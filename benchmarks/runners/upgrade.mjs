// Offline historical upgrade. Requires the v0.6.0 tag, Python and Node 22+.
// With --older also verify v0.5.2 and v0.5.3. --dev1 uses the original
// pre-release writer at 019390b to create the first retelling.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Readable } from 'node:stream'
import { apply } from '../../index.js'

const root = await mkdtemp(path.join(tmpdir(), 'readkit upgrade-'))
const at = (...parts) => path.join(root, ...parts)
function cli(script) {
  return (...args) => execFileSync(process.env.READKIT_PYTHON ?? 'python', [script, ...args],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } })
}

function host(register, library) {
  const routes = {}
  register({ tools: { register() {} }, effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } } },
    { library, python: 'offline-missing-python' })
  return async (action, data, expected = 200) => {
    const url = '/readkit/api/' + action
    const route = routes[url.split('?')[0]]
    if (!route?.handler) {
      const res = await routes['/readkit/api'].resource(new Request('http://localhost' + url))
      assert.equal(res.status, expected, action)
      return res.json()
    }
    const req = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []),
      { method: data ? 'POST' : 'GET', url, headers: { 'content-type': 'application/json' } })
    let status, body
    await route.handler(req, { writeHead(n) { status = n }, end(raw) { body = JSON.parse(String(raw)) } })
    assert.equal(status, expected, action + ' ' + JSON.stringify(body))
    return body
  }
}

async function compare(a, b) {
  const entries = (await readdir(a, { recursive: true })).sort()
  assert.deepEqual((await readdir(b, { recursive: true })).sort(), entries)
  for (const file of await readdir(a, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const src = path.join(file.parentPath, file.name)
    assert.deepEqual(await readFile(path.join(b, path.relative(a, src))), await readFile(src), src)
  }
  return entries.length
}

try {
  const historical = (name, tag = 'v0.6.0') => execFileSync('git', ['show', tag + ':' + name], { windowsHide: true })
  async function loadVersion(folder, revision) {
    const manifest = JSON.parse(historical('package.json', revision))
    await mkdir(at(folder, 'readkit'), { recursive: true })
    for (const name of ['package.json', 'readkit/readkit.py', ...manifest.files.filter(f => f.endsWith('.js'))])
      await writeFile(at(folder, name), historical(name, revision))
    return import(pathToFileURL(at(folder, 'index.js')))
  }
  const old = await loadVersion('old', 'v0.6.0')
  const previous = cli(at('old', 'readkit', 'readkit.py'))
  const current = cli('readkit/readkit.py')
  const library = at('旧书库'), book = path.join(library, 'River')
  await writeFile(at('River.txt'), 'The river reaches the sea. '.repeat(40))
  previous('ingest', at('River.txt'), '--out', library)
  await mkdir(path.join(book, 'notes'))
  await writeFile(path.join(book, 'notes', '01.md'), '旧笔记')
  await writeFile(at('zh.md'), '# 河流\n\n河流汇入大海。')
  previous('translate', 'publish', book, '1', '--file', at('zh.md'))
  const { edition } = JSON.parse(previous('illustrate', 'init', book, '1'))
  await writeFile(at('art.html'), '<html><body><figure>河流</figure></body></html>')
  previous('illustrate', 'publish', book, edition, '--file', at('art.html'))
  const legacy = host(old.apply, library)
  const [item] = (await legacy('books')).books
  const state = { last: 1, completed: [1], updated: 100, mode: 'parallel', level: 'B2',
    ratio: 15, positions: { 1: { ratio: .66, mode: 'original' } } }
  const record = { id: item.id, readingKey: item.readingKey, base: 0, state }
  await legacy('reading', record)
  await legacy('bookmarks', { id: item.id, no: 1, offset: 9 })
  const card = (await legacy('learning?action=vocab', { en: 'river', zh: '河流' })).item
  const review = (await legacy('learning?action=review', { id: card.id, grade: 3 })).item
  // A real v0.6.0 store plus an extension a newer writer must preserve.
  const oldFile = path.join(library, '.readkit', 'reading.json')
  const oldStore = JSON.parse(await readFile(oldFile, 'utf8'))
  const extension = { label: '旧版标记', history: [1, 3, 5] }
  Object.values(oldStore.books)[0].extension = extension
  await writeFile(oldFile, JSON.stringify(oldStore))
  previous('backup', library, at('v060'))
  const working = at('working')
  current('restore', at('v060'), working)
  await compare(library, working)
  let firstDraft
  if (process.argv.includes('--dev1')) {
    const dev = await loadVersion('dev1', '019390b45226ed785cc0fa95250c9e86ba13c53d')
    const writer = host(dev.apply, working)
    const { sourceHash } = await writer('chapter?id=River&no=1')
    firstDraft = (await writer('retell', {
      id: 'River', no: 1, sourceHash, action: 'save', base: 0, text: '初稿',
    })).versions[0]
    assert.equal(firstDraft.text, '初稿')
  }
  const upgraded = host(apply, working)
  const [migrated] = (await upgraded('books')).books
  assert.deepEqual(migrated.reading.extension, extension)
  const next = { ...state, updated: 200, positions: { 1: { ratio: .83, mode: 'original' } } }
  const save = { id: item.id, readingKey: migrated.readingKey, base: state.updated, state: next }
  await upgraded('reading', save)
  await upgraded('reading', save, 409)
  const chapter = await upgraded('chapter?id=River&no=1')
  const ref = { id: 'River', no: 1, sourceHash: chapter.sourceHash }
  if (firstDraft) {
    assert.deepEqual((await upgraded('retell', { ...ref, action: 'list' })).versions, [firstDraft])
    await upgraded('retell', { ...ref, action: 'save', base: 0, text: '过期稿' }, 409)
  } else {
    await upgraded('retell', { ...ref, action: 'save', base: 0, text: '初稿' })
  }
  await upgraded('retell', { ...ref, action: 'save', base: 1, text: '修订稿' })
  current('backup', working, at('v070'))
  const target = at('other', 'restored')
  current('restore', at('v070'), target)
  const restored = host(apply, target)
  const [copy] = (await restored('books')).books
  assert.notEqual(copy.readingKey, item.readingKey)
  assert.deepEqual(copy.reading, { ...next, extension, title: copy.reading.title })
  await restored('reading', record, 409)
  assert.equal((await restored('bookmarks?id=River')).bookmarks[0].offset, 9)
  assert.deepEqual((await restored('learning?action=vocab')).items[0], review)
  const { versions } = await restored('retell', { ...ref, action: 'list' })
  assert.deepEqual(versions.map(v => v.text), ['初稿', '修订稿'])
  if (firstDraft) {
    assert.deepEqual(versions[0], firstDraft)
    console.log('dev.1 retelling and timestamp preserved, stale revision rejected')
  }
  const reloaded = await restored('chapter?id=River&no=1')
  assert.equal(reloaded.sourceHash, ref.sourceHash)
  assert.deepEqual(reloaded.translation.blocks, ['河流汇入大海。'])
  assert.equal(reloaded.translation.stale, false)
  assert.equal(reloaded.translation.aligned, true)
  const [illustration] = (await restored('illustrated?id=River')).editions
  assert.equal(illustration.edition, edition)
  assert.equal(illustration.stale, false)
  assert.equal(await readFile(path.join(target, 'River/notes/01.md'), 'utf8'), '旧笔记')
  assert.deepEqual(JSON.parse(await readFile(oldFile, 'utf8')), oldStore)
  assert.ok((await restored('search?id=River&q=sea')).total)

  // Roll back into a new directory using the previous writer's own backup.
  // Never ask the old plugin to touch the new copy or its recovery files.
  const rolledBack = at('rollback-060')
  previous('restore', at('v060'), rolledBack)
  await compare(library, rolledBack)
  const previousHost = host(old.apply, rolledBack)
  const [prior] = (await previousHost('books')).books
  assert.equal(prior.reading.updated, state.updated)
  assert.equal(prior.reading.positions[1].ratio, .66)
  assert.deepEqual((await previousHost('learning?action=vocab')).items[0], review)
  assert.equal((await previousHost('bookmarks?id=River')).bookmarks[0].offset, 9)
  assert.deepEqual((await previousHost('chapter?id=River&no=1')).translation.blocks, ['河流汇入大海。'])
  assert.equal((await previousHost('illustrated?id=River')).editions[0].edition, edition)
  await compare(at('v070', 'library'), working)
  await compare(at('v070', 'library'), target)
  console.log('v0.6.0 and upgraded backup entries:', await compare(library, at('v060', 'library')),
    await compare(working, target))

  // The earliest tag predates the backup command. Use the current CLI to
  // take its first snapshot, and the original writer for the next tag.
  if (process.argv.includes('--older')) for (const tag of ['v0.5.2', 'v0.5.3']) {
    const script = at(tag + '.py')
    await writeFile(script, historical('readkit/readkit.py', tag))
    const writer = cli(script)
    const source = at(tag, '原库'), dir = path.join(source, 'River')
    writer('ingest', at('River.txt'), '--out', source)
    await mkdir(path.join(dir, 'notes'))
    await writeFile(path.join(dir, 'notes/01.md'), tag)
    writer('translate', 'publish', dir, '1', '--file', at('zh.md'))
    const art = JSON.parse(writer('illustrate', 'init', dir, '1'))
    writer('illustrate', 'publish', dir, art.edition, '--file', at('art.html'))
    const archive = at(tag, 'backup'), destination = at(tag, 'restored')
    const backup = tag === 'v0.5.2' ? current : writer
    backup('backup', source, archive)
    current('restore', archive, destination)
    const count = await compare(source, destination)
    const reader = host(apply, destination)
    const [first] = (await reader('books')).books
    assert.equal(first.id, 'River')
    assert.deepEqual((await reader('chapter?id=River&no=1')).translation.blocks, ['河流汇入大海。'])
    assert.equal((await reader('illustrated?id=River')).editions[0].edition, art.edition)
    await reader('reading', { ...record, readingKey: first.readingKey })
    assert.equal((await host(apply, destination)('books')).books[0].reading.updated, state.updated)
    assert.equal(await readFile(path.join(destination, 'River/notes/01.md'), 'utf8'), tag)
    await compare(source, path.join(archive, 'library'))
    const rollback = at(tag, 'rollback')
    backup('restore', archive, rollback)
    await compare(source, rollback)
    assert.match(writer('show', path.join(rollback, 'River'), '1'), /river reaches the sea/)
    await compare(source, rollback)
    assert.equal((await reader('books')).books[0].reading.updated, state.updated)
    console.log(tag, 'restored entries, first reading save and rollback:', count)
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
