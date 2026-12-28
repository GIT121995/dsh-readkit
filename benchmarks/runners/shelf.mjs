import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../../index.js'

const library = await mkdtemp(path.join(tmpdir(), 'readkit-shelf-'))
try {
  const routes = {}
  apply({ tools: { register() {} }, effect(fn) { fn() },
    webServer: { register(route) { routes[route.path] = route } } }, { library })
  const toc = Array.from({ length: 30 }, (_, i) => ({ no: i + 1, title: 'Chapter ' + i, file: i + '.md' }))
  for (let i = 0; i < 40; i++) {
    const dir = path.join(library, 'Book' + i)
    await mkdir(path.join(dir, 'notes'), { recursive: true })
    await writeFile(path.join(dir, '00_meta.json'), JSON.stringify({ toc }))
    await Promise.all([1,2,3].map(n =>
      writeFile(path.join(dir, 'notes', n + '_讲稿_示例.md'), '## 3 分钟版\n' + 'x'.repeat(80))))
  }
  const samples = []
  for (let i = 0; i < 11; i++) {
    const request = new Request('http://localhost/readkit/api/books')
    const start = performance.now()
    const { books } = await (await routes['/readkit/api'].resource(request)).json()
    samples.push(performance.now() - start)
    assert.equal(books.length, 40)
    assert.ok(books.every(b => b.done === 3 && b.chapters === 30))
  }
  const cold = samples.shift()
  samples.sort((a,b) => a-b)
  console.log('Shelf ms', { first: +cold.toFixed(2), median: +((samples[4]+samples[5])/2).toFixed(2), max: +samples.at(-1).toFixed(2) })
} finally {
  await rm(library, { recursive: true, force: true, maxRetries: 3 })
}
