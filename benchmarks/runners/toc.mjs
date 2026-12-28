// Compare warm directory lookups against a built reference checkout.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chapterEntry } from '../../library-index.js'

const baseline = await import(pathToFileURL(resolve(process.argv[2], 'library-index.js')))
const readers = [baseline.chapterEntry, chapterEntry]
const dir = await mkdtemp(join(tmpdir(), 'rk-toc-'))
try {
  for (const count of [6, 480]) {
    const toc = Array.from({ length: count }, (_, i) => ({
      no: i + 1, title: '第' + (i + 1) + '章 山谷', file: 'chapter-' + i + '.md', chars: 40000,
    }))
    const data = JSON.stringify({ toc })
    assert.ok(Buffer.byteLength(data) <= 65536)
    await writeFile(join(dir, '00_meta.json'), data)
    for (let round = 0; round < 3; round++) {
      const samples = [[], []]
      for (let i = -8; i < 200; i++) {
        for (const k of i % 2 ? [1, 0] : [0, 1]) {
          await Promise.all([1, 2, 3, 4].map(async j => {
            const no = (j * 31 + i + 100 * count) % count + 1
            const start = performance.now()
            const row = await readers[k](dir, no)
            if (i >= 0) samples[k].push(performance.now() - start)
            assert.equal(row.file, toc[no - 1].file)
          }))
        }
      }
      const p50p95p99 = samples.map(times => {
        times.sort((a, b) => a - b)
        return [399, 759, 791].map(j => +times[j].toFixed(3))
      })
      console.log(JSON.stringify({ count, round, bytes: Buffer.byteLength(data), p50p95p99 }))
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}
