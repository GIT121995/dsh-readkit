import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'
import { readingKeys } from '../reading.js'

// A disposable subprocess exits without running finally blocks, exactly at
// the filesystem boundary under test. No production fault switches.
const script = `
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { apply } from './index.js'
const [library, target, mode] = process.argv.slice(1)
const rename = fs.rename
fs.rename = async (src, dest) => {
  const match = target === 'book' ? src === path.join(library, 'Alpha') : dest === path.join(library, '.readkit', target)
  if (mode === 'rollback' && src === path.join(library, 'Alpha')) throw new Error('move failed')
  if (match && mode === 'fail') throw new Error('simulated disk failure')
  await rename(src, dest)
  if (match && (mode === 'exit' || (mode === 'rollback' && path.basename(src) === target))) process.exit(71)
}
syncBuiltinESMExports()
const routes = {}
apply({ tools: { register() {} }, effect(fn) { fn() },
  webServer: { register(r) { routes[r.path] = r } } }, { library })
await routes['/readkit/api/remove'].handler({ method: 'DELETE', url: '/readkit/api/remove?id=Alpha' },
  { writeHead(status) { console.log(status) }, end() {} })
`
async function fixture(t) {
  const library = await mkdtemp(path.join(tmpdir(), 'readkit removal-'))
  t.after(() => rm(library, { recursive: true, force: true, maxRetries: 3 }))
  const dir = path.join(library, 'Alpha')
  const state = path.join(library, '.readkit')
  await mkdir(state)
  await mkdir(dir)
  const meta = { source: 'original', chars: 12, toc: [], chapters: 0, book: 'Alpha' }
  const { edition } = readingKeys(dir, meta)
  const mark = { no: 1, title: 'one', excerpt: 'text', offset: 0, createdAt: 'date' }
  const files = {
    'Alpha/00_meta.json': meta, 'Alpha/note.md': 'reader note',
    '.readkit/reading.json': { schemaVersion: 1, books: { [edition]: { updated: 42 }, other: {} } },
    '.readkit/bookmarks.json': { Alpha: [mark], Beta: [mark] },
    '.readkit/learning-cache.json': { generated: { 'Alpha|1': 1, 'Beta|1': 2 }, tts: { sound: 3 } },
  }
  for (const [file, value] of Object.entries(files)) await writeFile(path.join(library, file), JSON.stringify(value))
  function remove(target, mode) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, library, target, mode],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 })
    assert.equal(child.status, ['exit', 'rollback'].includes(mode) ? 71 : 0, child.stderr)
    if (!['exit', 'rollback'].includes(mode)) assert.equal(child.stdout.trim(), mode === 'fail' ? '500' : '200')
  }
  async function restart(folder = library) {
    const routes = {}
    apply({ tools: { register() {} }, effect(fn) { fn() },
      webServer: { register(r) { routes[r.path] = r } } }, { library: folder })
    const res = await routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/books'))
    return res.json()
  }
  async function intact(folder = library) {
    for (const [file, value] of Object.entries(files))
      assert.equal(await readFile(path.join(folder, file), 'utf8'), JSON.stringify(value))
    assert.equal((await readdir(path.join(folder, '.readkit'))).length, 3)
  }
  return { library, state, remove, restart, intact }
}

for (const stop of ['bookmarks.json', 'book']) {
  test('offline backup carries removal recovery across a path change at ' + stop, async t => {
    const f = await fixture(t)
    f.remove(stop, 'exit')
    const root = await mkdtemp(path.join(tmpdir(), 'readkit recovery-'))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
    const backup = path.join(root, 'snapshot')
    const restored = path.join(root, 'restored')
    for (const args of [['backup', f.library, backup], ['restore', backup, restored]]) {
      const child = spawnSync(process.env.READKIT_PYTHON || 'python', ['-B', '-S', 'readkit/readkit.py', ...args],
        { encoding: 'utf8', windowsHide: true, timeout: 20000 })
      assert.equal(child.status, 0, child.stderr)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const shelf = await f.restart(restored)
      assert.ok(!shelf.readingUnavailable)
      if (stop === 'book') {
        assert.equal(shelf.books.length, 0)
        const marks = JSON.parse(await readFile(path.join(restored, '.readkit/bookmarks.json')))
        assert.deepEqual(Object.keys(marks), ['Beta'])
      } else {
        await f.intact(restored)
      }
    }
    const journal = '.readkit/removal-v1/pending'
    assert.deepEqual(await readFile(path.join(f.library, journal)), await readFile(path.join(backup, 'library', journal)))
    await assert.rejects(readFile(path.join(restored, journal)), { code: 'ENOENT' })
  })
}

test('failure replacing bookmarks restores all records and keeps the book', async t => {
  const f = await fixture(t)
  f.remove('bookmarks.json', 'fail')
  await f.intact()
})

for (const name of ['reading.json', 'bookmarks.json', 'learning-cache.json']) {
  test('restart undoes interrupted removal after replacing ' + name, async t => {
    const f = await fixture(t)
    f.remove(name, 'exit')
    await Promise.all([f.restart(), f.restart()])
    await f.intact()
  })
}

test('restart finishes committed removal without touching the replacement book', async t => {
  const f = await fixture(t)
  f.remove('book', 'exit')
  const dir = path.join(f.library, 'Alpha')
  await mkdir(dir)
  await writeFile(path.join(dir, 'replacement'), 'new')
  await f.restart()
  assert.equal(await readFile(path.join(dir, 'replacement'), 'utf8'), 'new')
  assert.equal((await readdir(f.state)).length, 3)
  const load = async name => JSON.parse(await readFile(path.join(f.state, name), 'utf8'))
  assert.deepEqual((await load('reading.json')).books, { other: {} })
  assert.deepEqual(Object.keys(await load('bookmarks.json')), ['Beta'])
  assert.deepEqual(await load('learning-cache.json'), { generated: { 'Beta|1': 2 }, tts: { sound: 3 } })
})

test('recovery refuses to overwrite an externally changed store', async t => {
  const f = await fixture(t)
  f.remove('reading.json', 'exit')
  const file = path.join(f.state, 'reading.json')
  const replacement = '{"schemaVersion":1,"books":{"new":{}}}'
  await writeFile(file, replacement)
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.equal(await readFile(file, 'utf8'), replacement)
  assert.equal(await readFile(path.join(f.library, 'Alpha/note.md'), 'utf8'), '"reader note"')
})

test('failure moving the book restores all three original files', async t => {
  const f = await fixture(t)
  f.remove('book', 'fail')
  await f.intact()
})

test('restart can resume a partially completed rollback', async t => {
  const f = await fixture(t)
  f.remove('reading.json', 'rollback')
  await f.restart()
  await f.intact()
})

test('an interrupted rollback survives a later conflict and two more restarts', async t => {
  const f = await fixture(t)
  f.remove('reading.json', 'rollback')
  const job = path.join(f.state, 'removal-v1')
  const mark = path.join(f.state, 'bookmarks.json')
  const cache = path.join(f.state, 'learning-cache.json')
  const remaining = await readFile(mark)
  const original = await readFile(cache)
  await assert.rejects(readFile(path.join(job, 'reading.json')), { code: 'ENOENT' })
  await writeFile(cache, 'external')
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.deepEqual(await readFile(mark), remaining)
  assert.equal(await readFile(cache, 'utf8'), 'external')
  await writeFile(cache, original)
  await f.restart()
  await f.restart()
  await f.intact()
})

test('unowned recovery directories are never recursively discarded', async t => {
  const f = await fixture(t)
  const job = path.join(f.state, 'removal-v1')
  await mkdir(job)
  await writeFile(path.join(job, 'reading.json'), 'keep me')
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.equal(await readFile(path.join(job, 'reading.json'), 'utf8'), 'keep me')
})

test('preflight rejects later store conflicts before restoring earlier stores', async t => {
  const f = await fixture(t)
  f.remove('bookmarks.json', 'exit')
  const job = path.join(f.state, 'removal-v1')
  const reading = path.join(f.state, 'reading.json')
  const previous = await readFile(reading)
  const backup = await readFile(path.join(job, 'reading.json'))
  await writeFile(path.join(f.state, 'bookmarks.json'), 'external')
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.deepEqual(await readFile(reading), previous)
  assert.deepEqual(await readFile(path.join(job, 'reading.json')), backup)
})

test('damaged commit plan preserves the moved book until repair', async t => {
  const f = await fixture(t)
  f.remove('book', 'exit')
  const job = path.join(f.state, 'removal-v1')
  const pending = path.join(job, 'pending')
  const original = await readFile(pending)
  const plan = JSON.parse(original)
  delete plan.files['bookmarks.json']
  await writeFile(pending, JSON.stringify(plan))
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.equal(await readFile(path.join(job, 'book/note.md'), 'utf8'), '"reader note"')
  await writeFile(pending, original)
  await f.restart()
  await assert.rejects(readFile(pending), { code: 'ENOENT' })
})

test('damaged last backup blocks the whole rollback until repaired', async t => {
  const f = await fixture(t)
  f.remove('learning-cache.json', 'exit')
  const job = path.join(f.state, 'removal-v1')
  const last = path.join(job, 'learning-cache.json')
  const backup = await readFile(last)
  const visible = path.join(f.state, 'reading.json')
  const pending = await readFile(visible)
  await writeFile(last, 'changed')
  assert.equal((await f.restart()).readingUnavailable, true)
  assert.deepEqual(await readFile(visible), pending)
  assert.equal(await readFile(last, 'utf8'), 'changed')
  await writeFile(last, backup)
  await f.restart()
  await f.intact()
})
