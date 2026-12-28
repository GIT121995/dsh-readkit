// Offline candidate. Keep source coordinates independent of search normalization.
const maxPassages = 200
const maxUnits = 24000
const windowSize = 800
const stride = 600

// UTF-16 offsets, end exclusive. Move boundaries away from surrogate pairs.
function boundary(text, offset) {
  return offset > 0 && /[\uDC00-\uDFFF]/.test(text[offset]) ? offset - 1 : offset
}

function* terms(text) {
  for (const [part] of text.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|[\p{Script=Latin}\p{N}]+/gu)) {
    if (!/\p{Script=Han}/u.test(part)) {
      yield part
      continue
    }
    let previous = ''
    for (const char of part) {
      if (previous) yield previous + char
      yield char
      previous = char
    }
  }
}

// Score overlapping windows so a single very long block cannot hide its end.
// Count only query terms in memory. Document frequency is over windows.
function rank(blocks, query, method) {
  const wanted = new Set(terms(query))
  const frequency = new Map()
  const windows = []
  let total = 0
  for (const [index, block] of blocks.entries()) {
    for (let pos = 0; pos < block.length; pos += stride) {
      const start = boundary(block, pos)
      const end = boundary(block, Math.min(block.length, pos + windowSize))
      const counts = new Map()
      let length = 0
      for (const term of terms(block.slice(start, end))) {
        length++
        if (wanted.has(term)) counts.set(term, (counts.get(term) ?? 0) + 1)
      }
      for (const term of counts.keys()) frequency.set(term, (frequency.get(term) ?? 0) + 1)
      total += length
      windows.push({ index, start, end, length, counts })
      if (end === block.length) break
    }
  }
  const average = total / windows.length || 1
  const best = new Map()
  for (const { index, start, end, length, counts } of windows) {
    let score = 0
    for (const [term, count] of counts) {
      if (method === 'overlap') {
        score++
      } else {
        const df = frequency.get(term)
        const idf = Math.log1p((windows.length - df + 0.5) / (df + 0.5))
        score += idf * count * 2.2 / (count + 1.2 * (0.25 + 0.75 * length / average))
      }
    }
    if (!best.has(index) || score > best.get(index).score) best.set(index, { index, start, end, score })
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.index - b.index)
}

function passage(blocks, index, start, end) {
  return { paragraph: index + 1, start, end, source: blocks[index].slice(start, end) }
}

export function selectEvidence(blocks, text, method = 'context') {
  if (!['context', 'overlap'].includes(method)) throw new RangeError('Unknown strategy')
  const total = blocks.reduce((n, block) => n + block.length, 0)
  if (blocks.length <= maxPassages && total <= maxUnits) {
    return blocks.map((block, i) => passage(blocks, i, 0, block.length))
  }
  const ranked = rank(blocks, text, method)
  const byIndex = new Map(ranked.map(w => [w.index, w]))
  const chosen = new Map()
  let remaining = maxUnits
  function add(w, slots = maxPassages, reserve = 0) {
    if (!w || chosen.has(w.index) || chosen.size >= slots || w.end - w.start > remaining - reserve) return
    chosen.set(w.index, w)
    remaining -= w.end - w.start
  }
  if (method === 'context') {
    // Reserve room for adjacent explanations and coverage outside lexical hits.
    for (const w of ranked) if (w.score > 0) add(w, 120, 9600)
    for (const index of [...chosen.keys()]) {
      add(byIndex.get(index - 1), 160, 4800)
      add(byIndex.get(index + 1), 160, 4800)
    }
    // Endpoints first, then bisect the gaps. Avoid a prefix bias on zero matches.
    if (ranked.length) {
      add(byIndex.get(0))
      add(byIndex.get(blocks.length - 1))
      for (let step = 2; step < blocks.length * 2 && chosen.size < maxPassages && remaining; step *= 2) {
        for (let i = 1; i < step; i += 2) add(byIndex.get(Math.floor(i * blocks.length / step)))
      }
    }
  }
  for (const w of ranked) add(w)
  // Use the remaining budget to expand each selected window in place.
  const selected = [...chosen.values()]
  return selected.map(({ index, start, end, score }, i) => {
    const block = blocks[index]
    const extra = Math.min(block.length - (end - start), Math.floor(remaining / (selected.length - i)))
    const left = score ? Math.min(start, Math.max(Math.floor(extra / 2), extra - (block.length - end))) : 0
    const from = boundary(block, start - left)
    const to = boundary(block, Math.min(block.length, from + end - start + extra))
    remaining -= to - from - (end - start)
    return passage(blocks, index, from, to)
  })
}
