// Capture the real check request at the model boundary, without calling a model.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { retell } from '../../retell.js'
import { selectEvidence } from '../../core/evidence/select.js'
import { cases } from '../fixtures/retell-v1.mjs'

assert.equal(new Set(cases.map(c => c.id)).size, 12)
assert.equal(cases.length, 12)
const rows = [], comparison = []
for (const { id, blocks, text, required } of cases) {
  const sourceHash = createHash('sha256').update(blocks.join('\n\n')).digest('hex')
  const body = { action: 'check', no: 1, sourceHash, text, language: id.split('-')[1] }
  for (const [n, quote] of required) assert.ok(quote && blocks[n - 1]?.includes(quote), id)
  let sent
  await retell('fixture', 'fixture/book', body, async () => ({ blocks, sourceHash }),
    async ({ messages }) => {
      const { retelling, passages } = JSON.parse(messages[0].content)
      assert.equal(retelling, text)
      assert.equal(sent, undefined)
      sent = passages
      const { paragraph, source } = sent[0]
      // A valid stub response only lets the real request finish. Never score it.
      return JSON.stringify([{ paragraph, quote: source.slice(0, 8), comment: 'fixture' }])
    })
  const row = { id }
  for (const method of ['prefix', 'overlap', 'context']) {
    const passages = method === 'prefix' ? sent : selectEvidence(blocks, text, method)
    const units = passages.reduce((sum, p) => sum + p.source.length, 0)
    assert.ok(passages.length <= 200 && units <= 24000, id)
    assert.equal(new Set(passages.map(p => p.paragraph)).size, passages.length, id)
    for (const p of passages) {
      const original = blocks[p.paragraph - 1]
      assert.ok(p.source, id)
      assert.equal(original.slice(p.start ?? 0, p.end ?? p.source.length), p.source, id)
    }
    const missing = list => required.filter(([n, quote]) =>
      !list.some(p => p.paragraph === n && p.source.includes(quote))).map(([n]) => n)
    const missed = missing(passages)
    row[method] = required.length ? (missed.join(',') || 'ok') : 'n/a'
    rows.push({ id, method, units, sent: passages.length, missed,
      recall5: required.length ? 1 - missing(passages.slice(0, 5)).length / required.length : null,
      complete: required.length ? missed.length === 0 : null,
      paragraphs: passages.map(p => p.paragraph) })
  }
  comparison.push(row)
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows))
} else {
  console.table(comparison)
  for (const method of ['prefix', 'overlap', 'context']) {
    const scored = rows.filter(row => row.method === method && row.complete !== null)
    const mean = scored.reduce((sum, row) => sum + row.recall5, 0) / scored.length
    console.log(method, 'complete:', scored.filter(row => row.complete).length, '/', scored.length,
      'Recall@5:', mean.toFixed(3), 'excluded:', cases.length - scored.length)
  }
}
