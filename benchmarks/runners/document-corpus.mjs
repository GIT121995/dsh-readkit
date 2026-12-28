// Offline acceptance on caller-supplied fixtures. No original documents or text in the report.
// Usage: node benchmarks/runners/document-corpus.mjs unpacked-plugin file1 [file2 ...] [--empty blank.docx ...]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [plugin, ...inputs] = process.argv.slice(2)
assert.ok(plugin && inputs.length, 'Supply a plugin root and one or more documents')
const { apply } = await import(pathToFileURL(path.resolve(plugin, 'index.js')))
const blank = inputs.indexOf('--empty')
if (blank !== -1) {
  assert.ok(blank + 1 < inputs.length, 'Provide at least one expected empty document')
  inputs.splice(blank, 1)
}
const python = process.env.READKIT_PYTHON || 'python'
const digest = data => createHash('sha256').update(data).digest('hex')
const root = await mkdtemp(path.join(tmpdir(), 'readkit-corpus-'))

async function result(library) {
  const dirs = (await readdir(library)).filter(name => name !== '.readkit')
  assert.equal(dirs.length, 1)
  const book = path.join(library, dirs[0])
  const meta = JSON.parse(await readFile(path.join(book, '00_meta.json'), 'utf8'))
  assert.ok(meta.chapters > 0 && meta.toc.length === meta.chapters)
  const chapters = []
  for (const chapter of meta.toc) {
    assert.equal(path.basename(chapter.file), chapter.file)
    const data = await readFile(path.join(book, 'chapters', chapter.file))
    assert.ok(new TextDecoder('utf8', { fatal: true }).decode(data).trim())
    chapters.push(digest(data))
  }
  return { meta, chapters }
}

async function check(input, index) {
  const dir = path.join(root, String(index))
  await mkdir(dir)
  const ext = path.extname(input).toLowerCase()
  const file = path.join(dir, 'Source' + ext)
  await copyFile(input, file)
  const hash = digest(await readFile(file))
  const report = { index, ext, hash }
  const empty = blank >= 0 && index >= blank
  const oracle = path.join(dir, 'oracle')
  const referenceImport = () => execFileSync(python,
    [path.resolve(plugin, 'readkit/readkit.py'), 'ingest', file, '--out', oracle],
    { windowsHide: true, timeout: 120000, stdio: 'pipe' })
  const unpublished = async dir => {
    const entries = await readdir(dir).catch(e => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    assert.deepEqual(entries.filter(name => name !== '.readkit'), [])
  }
  let native
  for (const offline of [true, false]) {
    const library = path.join(dir, offline ? 'native' : 'fallback')
    const tools = {}
    apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() }, webServer: { register() {} } },
      { library, root: path.resolve(plugin, 'readkit'), python: offline ? path.join(dir, 'missing') : python })
    try {
      await tools.readkit.execute({ action: 'ingest', file })
    } catch (error) {
      await unpublished(library)
      if (offline) continue
      if (!empty || !String(error.message).includes('NO_TEXT')) throw error
      assert.throws(referenceImport, e => e.status !== 0 && String(e.stderr).includes('NO_TEXT'))
      await unpublished(oracle)
      assert.equal(digest(await readFile(file)), hash)
      console.log(JSON.stringify({ ...report, rejected: 'NO_TEXT' }))
      return
    }
    assert.ok(!empty, 'Empty document was published')
    native = await result(library)
    report.path = offline ? 'native' : 'python'
    break
  }
  referenceImport()
  const reference = await result(oracle)
  assert.equal(digest(await readFile(file)), hash)
  report.chapters = native.meta.chapters
  report.chars = native.meta.chars
  report.referenceChars = reference.meta.chars
  delete native.meta.extract.extractor
  delete reference.meta.extract.extractor
  report.sameText = JSON.stringify(native.chapters) === JSON.stringify(reference.chapters)
  report.sameMeta = true
  try { assert.deepEqual(native.meta, reference.meta) } catch { report.sameMeta = false }
  console.log(JSON.stringify(report))
  if (!report.sameText || !report.sameMeta) process.exitCode = 1
}

try {
  for (const [index, input] of inputs.entries()) {
    try { await check(input, index) } catch (error) {
      console.log(JSON.stringify({ index, ext: path.extname(input), failed: error.code || error.name }))
      process.exitCode = 1
    }
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
