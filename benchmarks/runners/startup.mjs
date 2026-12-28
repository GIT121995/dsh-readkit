// Run with the path to a disposable git archive of the baseline as argv[2].
// Each sample measures a fresh Node process from module import to the first
// shelf response, including two real skill reads and mocked DSH registration.
import assert from 'node:assert/strict'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'

assert.ok(process.argv[2], 'Pass the extracted baseline directory')
const sample = `
const routes = {}, tools = {}, skills = []
const library = process.argv[1]
const start = performance.now()
const { apply } = await import('./index.js')
apply({ tools: { register(t) { tools[t.name] = t } }, effect(fn) { fn() },
  skills: { register(s) { skills.push(s) } },
  webServer: { register(r) { routes[r.path] = r } } }, { library })
const registered = performance.now()
const res = await routes['/readkit/api'].resource(new Request('http://localhost/readkit/api/books'))
if ((await res.json()).books.length !== 1 || skills.length !== 2) throw Error('Invalid fixture')
const shelf = performance.now()
console.log(JSON.stringify([registered - start, shelf - start]))
`
const library = await mkdtemp(path.join(tmpdir(), 'rk-startup-'))
try {
  const book = path.join(library, 'Alpha')
  await mkdir(book)
  await writeFile(path.join(book, '00_meta.json'), JSON.stringify({ book: 'Alpha', toc: [], chapters: 0, chars: 0 }))
  const roots = [path.resolve(process.argv[2]), process.cwd()]
  for (let round = 0; round < 3; round++) {
    const times = roots.map(() => [[], []])
    for (let i = 0; i < 20; i++) {
      for (const n of i % 2 ? [1, 0] : [0, 1]) {
        const elapsed = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', sample, library],
          { cwd: roots[n], encoding: 'utf8', windowsHide: true }))
        elapsed.forEach((time, j) => times[n][j].push(time))
      }
    }
    console.log('round', round+1, 'baseline/current [register, first shelf] median/p95 ms',
      JSON.stringify(times.map(group => group.map(values => {
        values.sort((a, b) => a - b)
        return [values[9], values[18]].map(v => Number(v.toFixed(2)))
      }))))
  }
} finally {
  await rm(library, { recursive: true, force: true, maxRetries: 3 })
}
