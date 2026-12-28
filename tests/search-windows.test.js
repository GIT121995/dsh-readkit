import { test } from 'node:test'
import assert from 'node:assert/strict'
import { windows } from '../benchmarks/runners/search-windows.mjs'

function fixture() {
  return { phase: 'repeat', label: 'candidate', run: 1, warmup: 0, splitAt2s: 3,
    startMs: [0, 1500, 2000, 2500, 3000], ms: [3, 35, 11, 33, 1],
    headersMs: [1, 33, 9, 30, 1], bodyMs: [1, 1, 1, 2, 0], parseMs: [1, 1, 1, 1, 0] }
}

test('resume windows include reconnect and assign boundary crossings by original start', () => {
  const first = fixture()
  const second = { ...first, run: 2, splitAt2s: 2 }
  const { runs, byLabel, combined } = windows([first, second])
  assert.deepEqual(runs.map(r => [r.first, r.initial.n, r.steady.n]), [[3, 3, 2], [3, 2, 3]])
  assert.equal(combined.initial.n + combined.steady.n, combined.all.n)
  assert.deepEqual(combined, byLabel.candidate)
  assert.deepEqual(combined.initial.slow10, { count: 3, headers: 2, gaps: 1, near500: 1 })
  assert.equal(combined.initial.slow30.gaps, 0)
  assert.equal(combined.steady.slow30.gaps, 0)
  assert.equal(combined.all.slow30.gaps, 2)
  assert.equal(combined.steady.p99, 33)
})

test('resume report rejects warmed, missing and misaligned measurements', () => {
  for (const change of [{ warmup: 24 }, { splitAt2s: 0 }, { splitAt2s: 4 },
    { bodyMs: [] }, { ms: [1, 35, 11, 33, 1] }]) {
    assert.throws(() => windows([{ ...fixture(), ...change }]))
  }
})
