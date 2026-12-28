import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../../index.js'

const library = await mkdtemp(path.join(tmpdir(), 'readkit-text-'))
try {
  const routes = {}, tools = {}
  apply({ tools: { register(t) { tools[t.name] = t } }, effect(fn) { fn() },
    webServer: { register(r) { routes[r.path] = r } } }, { library })
  const file = path.join(library, 'Book.md')
  const source = Array.from({ length: 24 }, (_, i) =>
    '# Chapter ' + (i + 1) + '\n\n' + 'The path along the river. '.repeat(50)).join('\n\n')
  await writeFile(file, source)
  const elapsed = []
  for (let i = 0; i < 6; i++) {
    const start = performance.now()
    await tools.readkit.execute({ action: 'ingest', file })
    if (i) elapsed.push(performance.now() - start)
  }
  const notes = path.join(library, 'Book', 'notes')
  await mkdir(notes)
  await Promise.all(Array.from({ length: 24 }, (_, i) =>
    writeFile(path.join(notes, (i + 1) + '_讲稿_示例.md'), '## 3 分钟版\n' + 'x'.repeat(80))))
  const reads = []
  for (let i = 0; i < 21; i++) {
    const req = new Request('http://localhost/readkit/api/chapter?id=Book&no=' + (i + 1))
    const start = performance.now()
    const chapter = await (await routes['/readkit/api'].resource(req)).json()
    if (i) reads.push(performance.now() - start)
    assert.equal(chapter.title, 'Chapter ' + (i + 1))
  }
  function median(values) {
    values.sort((a, b) => a - b)
    return Number(((values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2).toFixed(2))
  }
  console.log({ importMedianMs: median(elapsed), chapterMedianMs: median(reads) })
} finally {
  await rm(library, { recursive: true, force: true })
}
