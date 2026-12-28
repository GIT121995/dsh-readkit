import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectEvidence } from '../core/evidence/select.js'
import { cases } from '../benchmarks/fixtures/retell-v1.mjs'

test('all answerable v1 fixtures retain their evidence within the prefix budget', () => {
  for (const { id, blocks, text, required } of cases) {
    for (const strategy of ['overlap', 'context']) {
      const selected = selectEvidence(blocks, text, strategy)
      assert.ok(selected.length <= 200, id)
      assert.ok(selected.reduce((sum, p) => sum + p.source.length, 0) <= 24000, id)
      for (const [paragraph, quote] of required) {
        assert.ok(selected.some(p => p.paragraph === paragraph && p.source.includes(quote)), id)
      }
    }
  }
})

test('short chapters keep source order and repeated passages have distinct addresses', () => {
  const blocks = ['一', '重复', '二', '重复']
  const selected = selectEvidence(blocks, '重复')
  assert.deepEqual(selected.map(p => p.source), blocks)
  assert.deepEqual(selected.map(p => p.paragraph), [1, 2, 3, 4])
  assert.deepEqual(selectEvidence([], 'empty'), [])
})

test('context includes the heading next to a rare late hit and is deterministic', () => {
  const blocks = Array.from({ length: 900 }, (_, i) => '一般说明 ' + i)
  blocks[793] = '设备使用条件'
  blocks[794] = '只有完成认证才可启动。'
  const selected = selectEvidence(blocks, '启动前需要认证吗')
  assert.equal(selected[0].paragraph, 795)
  assert.ok(selected.some(p => p.paragraph === 794))
  assert.deepEqual(selected, selectEvidence(blocks, '启动前需要认证吗'))
})

test('long mixed text preserves exact UTF-16 coordinates without splitting surrogate pairs', () => {
  const blocks = Array.from({ length: 60 }, (_, i) => 'x' + '📖'.repeat(500) + i)
  blocks[51] += ' Ｕｎｉｑｕｅ passage'
  const selected = selectEvidence(blocks, 'Unique')
  assert.equal(selected[0].paragraph, 52)
  assert.match(selected[0].source, /Ｕｎｉｑｕｅ/)
  assert.equal(new Set(selected.map(p => p.paragraph)).size, selected.length)
  assert.ok(selected.reduce((sum, p) => sum + p.source.length, 0) <= 24000)
  for (const p of selected) {
    assert.equal(p.source, blocks[p.paragraph - 1].slice(p.start, p.end))
    assert.ok(p.source.isWellFormed())
  }
})
