import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { publishEdition, runEdition } from '../editions.js'
import { editionWrite, publishedBytes, recoverPublication } from '../publication.js'

const exec = promisify(execFile)
const py = process.env.READKIT_PYTHON || 'python'
const options = { windowsHide: true, timeout: 30000, env: { ...process.env, PYTHONUTF8: '1' } }
const cli = async (...args) => JSON.parse((await exec(py, ['readkit/readkit.py', ...args], options)).stdout)
const content = Buffer.from('# 河流\r\n\r\n甲\r\n\r\n乙\r\n')
const html = Buffer.from('<html><body><figure>河流</figure></body></html>')
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'rk-native-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const book = path.join(root, 'River')
  const dir = path.join(book, 'translations', 'zh')
  const folder = path.join(book, 'illustrated', '01-v1')
  const toc = [1, 2].map(no => ({ no, file: '0' + no + '.md', title: 'Part ' + no }))
  await mkdir(path.join(book, 'chapters'), { recursive: true })
  await writeFile(path.join(book, '00_meta.json'), JSON.stringify({ book: 'River', toc, chapters: 2 }))
  for (const c of toc) await writeFile(path.join(book, 'chapters', c.file), '# Part\n\nEnglish\n\nText')
  const run = async (kind, args) => JSON.parse(await runEdition({ root }, kind, { book, ...args }))
  const init = (kind, chapter = 1) => run(kind, { action: 'init', chapter })
  return { root, book, dir, folder, init, run }
}

test('native publication matches CLI receipts, preserves bytes and rejects invalid input', async t => {
  const { root, book, dir, folder, init, run } = await fixture(t)
  const file = path.join(root, 'zh.md'), glossaryFile = path.join(root, 'glossary.md')
  await writeFile(file, content)
  await writeFile(glossaryFile, 'River = 河流')
  const args = { action: 'publish', chapter: 1, file, glossaryFile }
  const receipt = await run('translate', args)
  assert.deepEqual(receipt, await cli('translate', 'publish', book, '1', '--file', file, '--glossary-file', glossaryFile))
  assert.deepEqual(await readFile(receipt.targetFile), content)
  assert.equal(await readFile(path.join(dir, '_glossary.md'), 'utf8'), 'River = 河流')
  const before = await readFile(receipt.manifest)
  for (const bad of ['missing title', '# 标题\n\n一', Buffer.from([255])]) {
    await writeFile(file, bad)
    await assert.rejects(run('translate', args))
  }
  await writeFile(file, content)
  await writeFile(glossaryFile, Buffer.from([255]))
  await assert.rejects(run('translate', args))
  assert.deepEqual(await readFile(receipt.manifest), before)
  const { edition } = await init('illustrate')
  await writeFile(file, html)
  const result = await run('illustrate', { action: 'publish', edition, file })
  assert.deepEqual(result, await cli('illustrate', 'publish', book, edition, '--file', file))
  const ready = await readFile(result.meta)
  await writeFile(file, '<html>' + 'x'.repeat(8 * 1024 * 1024))
  await assert.rejects(run('illustrate', { action: 'publish', edition, file }), /8 MiB/)
  assert.deepEqual(await readFile(result.meta), ready)
  for (const bad of ['<p>', '<html><script>', '<html>@import "x"', '<html><a href="//x">',
    '<html><iframe>', '<html><img src="https://example.org">', '<html>url(//x)']) {
    await writeFile(file, bad)
    await assert.rejects(run('illustrate', { action: 'publish', edition, file }))
  }
  await writeFile(file, html)
  await writeFile(receipt.targetFile, 'changed')
  await assert.rejects(run('illustrate', { action: 'publish', edition, file }), /已变化/)
  assert.deepEqual(await readFile(result.meta), ready)
  assert.deepEqual(await readFile(path.join(folder, 'index.html')), html)
})

test('book lock serializes chapters, rejects stale jobs and excludes independent writers', async t => {
  const { book, dir, init } = await fixture(t)
  const drafts = await Promise.all([init('translate'), init('translate', 2)])
  const commit = i => publishEdition(book, { kind: 'translate', chapter: i+1, content, guard: drafts[i] })
  await Promise.all([commit(0), commit(1)])
  const entries = JSON.parse(await readFile(drafts[0].manifest)).chapters
  assert.deepEqual(Object.values(entries).map(r => r.status), ['ready','ready'])
  await assert.rejects(commit(0), /译文已变化/)
  const next = await init('translate')
  await writeFile(next.sourceFile, '# Different\n\nHello\n\nWorld')
  await assert.rejects(publishEdition(book, { kind: 'translate', chapter: 1, content, guard: next }), /原文已变化/)
  await editionWrite(book, async () => {
    await assert.rejects(cli('translate', 'init', book, '1'), /其他进程/)
    await assert.rejects(exec(process.execPath, ['--input-type=module', '-e',
      "import {editionWrite} from './publication.js'; await editionWrite(process.argv[1], async()=>{})", book], options), /其他进程/)
  })
  assert.deepEqual(await readFile(path.join(dir, '01.md')), content)
})

test('a live Python owner excludes Node until the CLI returns', async t => {
  const { book, init } = await fixture(t)
  const holder = String.raw`
import subprocess, sys
from types import SimpleNamespace
from readkit import readkit
def hold(args):
    subprocess.run([sys.argv[2], '--input-type=module', '-e', sys.argv[3], args.book],
                   timeout=15, check=True)
readkit.edition_command(SimpleNamespace(book=sys.argv[1], func=hold))
`
  const probe = `
import assert from 'node:assert/strict'
import { editionWrite } from './publication.js'
await assert.rejects(editionWrite(process.argv[1], async () => {}), /其他进程/)
`
  await exec(py, ['-c', holder, book, process.execPath, probe], options)
  await init('translate')
  assert.ok(!(await readdir(book)).includes('.edition-write-v1'))
})

test('finishing a Node writer cannot fail or clear the next owner during handoff', async t => {
  const { book } = await fixture(t)
  // Hand off exactly when the old owner removes its private token.
  const child = `
import fs from 'node:fs/promises'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
const book = process.argv[1]
const lock = path.join(book, '.edition-write-v1')
const unlink = fs.unlink
fs.unlink = async file => {
  await unlink(file)
  if (path.dirname(file) === lock) await fs.rmdir(lock)
  await fs.mkdir(lock)
  await fs.writeFile(path.join(lock, 'next-owner'), 'held')
}
syncBuiltinESMExports()
const { editionWrite } = await import('./publication.js')
await editionWrite(book, async () => {})
`
  await exec(process.execPath, ['--input-type=module', '-e', child, book], options)
  assert.equal(await readFile(path.join(book, '.edition-write-v1', 'next-owner'), 'utf8'), 'held')
})

// Patch fs only in a disposable child. Exit immediately after the real rename.
const crash = `
import fs from 'node:fs/promises'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
const [book, stop, kind] = process.argv.slice(1)
const rename = fs.rename
fs.rename = async (a, b) => {
  await rename(a, b)
  if (path.basename(b) === stop) process.exit(71)
}
syncBuiltinESMExports()
const { publishEdition } = await import('./editions.js')
await publishEdition(book, kind === 'translate'
  ? { kind, chapter:1, content:Buffer.from('# New\\n\\nA\\n\\nB'), glossary:Buffer.from('new') }
  : { kind, edition:'01-v1', content:Buffer.from('<html>new</html>') })
`
async function interrupt(book, stop, kind = 'translate') {
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', crash, book, stop, kind], options),
    error => error.code === 71)
}

test('native crash before and after manifest move is recoverable from both engines', async t => {
  const { book, dir, folder, init } = await fixture(t)
  const draft = await init('translate')
  await interrupt(book, '01.md')
  await assert.rejects(publishedBytes(draft.targetFile))
  await init('translate')
  await assert.rejects(readFile(draft.targetFile), { code: 'ENOENT' })
  await publishEdition(book, { kind: 'translate', chapter: 1, content, glossary: Buffer.from('old') })
  await interrupt(book, '_glossary.md')
  assert.deepEqual(await publishedBytes(draft.targetFile), content)
  await cli('translate', 'list', book)
  assert.deepEqual(await readFile(draft.targetFile), content)
  assert.equal(await readFile(draft.glossary, 'utf8'), 'old')
  await init('illustrate')
  await interrupt(book, 'index.html', 'illustrate')
  await cli('illustrate', 'list', book)
  await assert.rejects(readFile(path.join(folder, 'index.html')), { code: 'ENOENT' })
  await interrupt(book, '00_translation.json')
  await init('translate')
  assert.equal(await readFile(draft.targetFile, 'utf8'), '# New\n\nA\n\nB')
  assert.equal(await readFile(draft.glossary, 'utf8'), 'new')
  assert.ok(!(await readdir(dir)).includes('.publish-v1'))
})

test('a second crash during rollback resumes with only the remaining backup', async t => {
  const { book, dir, init } = await fixture(t)
  const draft = await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content, glossary: Buffer.from('old') })
  const manifest = await readFile(draft.manifest)
  await interrupt(book, '_glossary.md')
  // Reentry recovers the journal before the next publish can start.
  await interrupt(book, '01.md')
  await assert.rejects(readFile(path.join(dir, '.publish-v1/old0')), { code: 'ENOENT' })
  assert.deepEqual(await readFile(draft.targetFile), content)
  assert.equal(await readFile(draft.glossary, 'utf8'), 'new')
  assert.equal((await publishedBytes(draft.glossary)).toString(), 'old')
  await editionWrite(book, () => recoverPublication(dir, '00_translation.json'))
  assert.deepEqual(await readFile(draft.manifest), manifest)
  assert.equal(await readFile(draft.glossary, 'utf8'), 'old')
  assert.ok(!(await readdir(dir)).includes('.publish-v1'))
})

test('unknown book lock owners are preserved by both writers', async t => {
  const { book, init } = await fixture(t)
  const lock = path.join(book, '.edition-write-v1')
  await mkdir(lock)
  await writeFile(path.join(lock, 'unknown'), 'keep')
  await assert.rejects(init('translate'), /冲突/)
  await assert.rejects(cli('translate', 'init', book, '1'), /写锁无效/)
  assert.deepEqual(await readdir(lock), ['unknown'])
  assert.equal(await readFile(path.join(lock, 'unknown'), 'utf8'), 'keep')
})

test('a conflict in the second body prevents even the first rollback move', async t => {
  const { book, dir, init } = await fixture(t)
  const draft = await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content, glossary: Buffer.from('old') })
  await interrupt(book, '_glossary.md')
  await writeFile(draft.glossary, 'external')
  await assert.rejects(editionWrite(book, () => recoverPublication(dir, '00_translation.json')), /冲突/)
  assert.deepEqual(await readFile(path.join(dir, '.publish-v1/old0')), content)
  assert.equal(await readFile(draft.glossary, 'utf8'), 'external')
  assert.equal(await readFile(draft.targetFile, 'utf8'), '# New\n\nA\n\nB')
})

test('Python writer interrupted during replacement can be resumed by a native initializer', async t => {
  const { book, dir, init } = await fixture(t)
  const draft = await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content })
  const child = String.raw`
import os,sys
from pathlib import Path
from readkit import readkit
book = Path(sys.argv[1])
source = book.parent / 'reply.md'
source.write_text('# New\n\nOne\n\nTwo', encoding='utf8')
orig = os.replace
def interrupt(a,b):
    orig(a,b)
    if Path(b).name == '01.md':
        os._exit(72)
os.replace = interrupt
sys.argv = ['readkit.py','translate','publish',str(book),'1','--file',str(source)]
readkit.main()
`
  await assert.rejects(exec(py, ['-c', child, book], options), error => error.code === 72)
  assert.deepEqual(await publishedBytes(draft.targetFile), content)
  await init('translate')
  assert.deepEqual(await readFile(draft.targetFile), content)
  assert.ok(!(await readdir(dir)).includes('.publish-v1'))
})

test('ordinary rename failure restores the old translation, glossary and manifest', async t => {
  const { book, dir, init } = await fixture(t)
  const draft = await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content, glossary: Buffer.from('old') })
  const manifest = await readFile(draft.manifest)
  const fail = crash.replace('await rename(a, b)', "if (path.basename(b) === '_glossary.md') throw Error('held glossary'); await rename(a, b)")
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', fail, book, 'unused', 'translate'], options),
    /held glossary/)
  assert.deepEqual(await readFile(draft.targetFile), content)
  assert.deepEqual(await readFile(draft.manifest), manifest)
  assert.equal(await readFile(draft.glossary, 'utf8'), 'old')
  assert.ok(!(await readdir(dir)).includes('.publish-v1'))
})

test('damaged backup and unsafe plan entries block native recovery without removing evidence', async t => {
  const { book, dir, init } = await fixture(t)
  const draft = await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content })
  await interrupt(book, '01.md')
  const journal = path.join(dir, '.publish-v1')
  const planFile = path.join(journal, 'plan.json')
  const plan = JSON.parse(await readFile(planFile))
  const current = await readFile(draft.targetFile)
  for (const name of ['../01.md', '..\\01.md', 'C:other.md', 'index.html']) {
    await writeFile(planFile, JSON.stringify([[name, ...plan[0].slice(1)]]))
    await assert.rejects(init('translate'), /冲突/)
    assert.deepEqual(await readFile(draft.targetFile), current)
  }
  await writeFile(planFile, JSON.stringify(plan))
  await writeFile(path.join(journal, 'old0'), 'corrupt')
  await assert.rejects(init('translate'), /冲突/)
  assert.equal(await readFile(path.join(journal, 'old0'), 'utf8'), 'corrupt')
  assert.deepEqual(await readFile(draft.targetFile), current)
})

test('illustration publish checks draft ownership and cannot replace a newer ready edition', async t => {
  const { book, init, folder } = await fixture(t)
  await publishEdition(book, { kind: 'translate', chapter: 1, content })
  const draft = await init('illustrate')
  const job = { kind: 'illustrate', edition: draft.edition, content: html, draftHash: draft.sourceHash }
  await publishEdition(book, job)
  await assert.rejects(publishEdition(book, { ...job, content: Buffer.from('<html>late</html>') }), /版本已变化/)
  assert.deepEqual(await readFile(path.join(folder, 'index.html')), html)
})

test('a truncated plan cannot discard the unlisted glossary backup in either engine', async t => {
  const { book, dir, init } = await fixture(t)
  await init('translate')
  await publishEdition(book, { kind: 'translate', chapter: 1, content, glossary: Buffer.from('old') })
  await interrupt(book, '_glossary.md')
  const file = path.join(dir, '.publish-v1/plan.json')
  const plan = await readFile(file)
  await writeFile(file, JSON.stringify(JSON.parse(plan).slice(0, 1)))
  await assert.rejects(init('translate'), /冲突/)
  await assert.rejects(cli('translate', 'list', book), /恢复记录无效/)
  assert.equal(await readFile(path.join(dir, '.publish-v1/old1'), 'utf8'), 'old')
  await writeFile(file, plan)
  await init('translate')
  assert.equal(await readFile(path.join(dir, '_glossary.md'), 'utf8'), 'old')
})
