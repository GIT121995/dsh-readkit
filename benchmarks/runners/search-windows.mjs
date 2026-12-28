// Summarize the uninstrumented --repeat --resume JSONL after hosts exit.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

function percentile(values, p) {
  values.sort((a, b) => a - b)
  return values[Math.ceil(p * values.length) - 1]
}

function split(row) {
  assert.equal(row.warmup, 0, 'use --resume to include reconnect')
  const cut = row.splitAt2s
  assert(Number.isInteger(cut) && cut > 0 && cut < row.ms.length, 'need samples on both sides of 2 s')
  for (const values of [row.startMs, row.headersMs, row.bodyMs, row.parseMs]) {
    assert.equal(values.length, row.ms.length)
  }
  assert.equal(row.startMs[0], 0)
  const samples = row.ms.map((ms, i) => {
    const start = row.startMs[i]
    if (i) assert(start >= row.startMs[i - 1])
    // A timestamp rounded to exactly 2000 may belong on either side.
    assert(i < cut ? start <= 2000 : start >= 2000)
    const headers = row.headersMs[i], body = row.bodyMs[i], parse = row.parseMs[i]
    assert([ms, headers, body, parse].every(v => Number.isFinite(v) && v >= 0))
    assert(Math.abs(ms - headers - body - parse) < .0021, 'misaligned timings')
    return { ms, start, headers, body, parse }
  })
  return { initial: samples.slice(0, cut), steady: samples.slice(cut), all: samples }
}

function summarize(groups) {
  const data = groups.flat()
  const p = (q, key = 'ms') => percentile(data.map(s => s[key]), q)
  function tail(threshold) {
    let count = 0, headers = 0, gaps = 0, near500 = 0
    for (const samples of groups) {
      let previous
      for (const s of samples) {
        if (s.ms < threshold) continue
        count++
        if (s.headers >= threshold) headers++
        if (previous !== undefined) {
          const delta = s.start - previous
          gaps++
          if (delta >= 475 && delta <= 525) near500++
        }
        previous = s.start
      }
    }
    return { count, headers, gaps, near500 }
  }
  return { n: data.length, p50: p(.5), p95: p(.95), p99: p(.99), max: p(1),
    headers95: p(.95, 'headers'), body95: p(.95, 'body'), parse95: p(.95, 'parse'),
    slow10: tail(10), slow30: tail(30) }
}

export function windows(rows) {
  const runs = rows.filter(r => r.phase === 'repeat').map(r => ({
    label: r.label, run: r.run, first: r.ms[0], ...split(r),
  }))
  assert(runs.length, 'empty search report')
  const describe = list => Object.fromEntries(['initial', 'steady', 'all'].map(key =>
    [key, summarize(list.map(r => r[key]))]))
  const labels = new Set(runs.map(r => r.label))
  return {
    runs: runs.map(r => ({ label: r.label, run: r.run, first: r.first, ...describe([r]) })),
    byLabel: Object.fromEntries([...labels].map(label => [label, describe(runs.filter(r => r.label === label))])),
    combined: describe(runs),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/)
  console.log(JSON.stringify(windows(lines.filter(Boolean).map(line => JSON.parse(line))), null, 2))
}
