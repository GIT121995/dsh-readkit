import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { SharedWork } from '../model-tasks.js'
import { callLlm } from '../studio-llm.js'

function services(stream, resolveModelInfo) {
  return { llm: { stream, resolveModelInfo },
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'local' }) } }
}
const invoke = (ctx, options = {}) => callLlm(ctx, (c, k) => c[k], options)

test('the shared model adapter normalizes input and only forwards visible text once', async () => {
  const requests = [], chunks = []
  const ctx = services(async function* (request) {
    requests.push(request)
    if (requests.length === 1) yield { type: 'text-delta', text: 'first' }
    yield { type: 'block-end', block: { type: 'text', text: 'complete' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, async () => ({ reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }))
  const onDelta = text => chunks.push(text)
  assert.equal(await invoke(ctx, { messages: [{ content: 'test' }], onDelta }), 'first')
  assert.equal(await invoke(ctx, { reasoningEffort: null, onDelta }), 'complete')
  assert.deepEqual(chunks, ['first', 'complete'])
  assert.equal(requests[0].reasoningEffort, 'low')
  assert.deepEqual(requests[0].messages, [{ role: 'user', content: [{ type: 'text', text: 'test' }] }])
  assert.ok(!('reasoningEffort' in requests[1]))
  await assert.rejects(invoke(services(async function* () { throw new Error('private details') })),
    { status: 502, message: '模型服务调用失败' })
})

test('simultaneous model work shares three slots and queued cancellation never starts a stream', async () => {
  let active = 0, peak = 0, started = 0
  const gate = Promise.withResolvers()
  const ctx = services(async function* () {
    started++
    active++
    peak = Math.max(peak, active)
    try { await gate.promise; yield { type: 'text-delta', text: 'ok' } }
    finally { active-- }
  })
  const stop = new AbortController()
  const tasks = Array.from({ length: 9 }, (_, i) => invoke(ctx, { signal: i === 5 ? stop.signal : undefined }))
  const done = Promise.allSettled(tasks)
  await tick()
  stop.abort()
  gate.resolve()
  const results = await done
  assert.equal(peak, 3)
  assert.equal(started, 8)
  assert.equal(results[5].reason.status, 499)
  assert.equal(results.filter(x => x.value === 'ok').length, 8)
})

test('cancellation during metadata lookup prevents model invocation', async () => {
  const stop = new AbortController()
  let calls = 0
  const ctx = services(async function* () { calls++ }, async () => { stop.abort() })
  await assert.rejects(invoke(ctx, { signal: stop.signal }), { status: 499 })
  assert.equal(calls, 0)
})

test('late chunks after cancellation are discarded even if the adapter returns normally', async () => {
  const stop = new AbortController()
  const chunks = []
  const ctx = services(async function* () {
    yield { type: 'text-delta', text: 'first' }
    stop.abort()
    yield { type: 'text-delta', text: 'late' }
  })
  await assert.rejects(invoke(ctx, { signal: stop.signal, onDelta: s => chunks.push(s) }), { status: 499 })
  assert.deepEqual(chunks, ['first'])
})

test('one subscriber can leave a shared task without stopping another', async () => {
  const work = new SharedWork()
  const gate = Promise.withResolvers()
  let calls = 0, active
  const run = async signal => { calls++; active = signal; return gate.promise }
  const a = new AbortController(), b = new AbortController()
  const first = work.join('key', a.signal, run)
  const second = work.join('key', b.signal, run)
  a.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(active.aborted, false)
  gate.resolve('result')
  assert.equal(await second, 'result')
  assert.equal(calls, 1)
  assert.equal(await work.join('key', b.signal, run), 'result')
  assert.equal(calls, 2)
})

test('last disconnect stops work and allows a fresh request', async () => {
  const work = new SharedWork()
  const client = new AbortController()
  let stopped = false
  const task = work.join('x', client.signal, signal => new Promise(resolve => {
    signal.addEventListener('abort', () => { stopped = true; resolve('cancelled') })
  }))
  await tick()
  client.abort()
  await assert.rejects(task, { name: 'AbortError' })
  assert.equal(stopped, true)
  assert.equal(await work.join('x', new AbortController().signal, async () => 'new'), 'new')
})

test('queue overload fails quickly and timeout discards a stalled adapter', async () => {
  const gate = Promise.withResolvers()
  const ctx = services(async function* () { await gate.promise })
  const jobs = Array.from({ length: 27 }, () => invoke(ctx))
  try {
    await assert.rejects(invoke(ctx), { status: 503 })
  } finally {
    gate.resolve()
    await Promise.all(jobs)
  }
  const hung = Promise.withResolvers()
  const stalled = services(async function* () { await hung.promise })
  try {
    await assert.rejects(invoke(stalled, { timeoutMs: 20 }), { status: 504 })
  } finally { hung.resolve() }
})

test('structured responses with valid-looking but truncated JSON must fail', async () => {
  const ctx = services(async function* () {
    yield { type: 'text-delta', text: '{"translations":["first"]}' }
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  })
  await assert.rejects(invoke(ctx), { status: 502 })
})

for (const reason of ['disconnect', 'unload']) {
  test('learning ' + reason + ' aborts the adapter without retry or cache write', { timeout: 6000 }, async t => {
    const library = await mkdtemp(path.join(tmpdir(), 'readkit-jobs-'))
    t.after(() => rm(library, { recursive: true, force: true, maxRetries: 3 }))
    const started = Promise.withResolvers()
    let calls = 0, stopped = false, handler
    const cleanup = []
    const fake = services(async function* ({ signal }) {
      calls++
      started.resolve()
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      stopped = true
      yield { type: 'text-delta', text: 'late' }
    })
    apply({
      get(name) { return fake[name] },
      tools: { register() {} },
      effect(start) { const dispose = start(); if (typeof dispose === 'function') cleanup.push(dispose) },
      webServer: { register(route) { if (route.path === '/readkit/api/learning') handler = route.handler } },
    }, { library })
    const req = Object.assign(Readable.from([Buffer.from('{"word":"valley"}')]), {
      method: 'POST', url: '/readkit/api/learning?action=lookup', headers: { 'content-type': 'application/json' },
    })
    const res = new EventEmitter()
    const finished = handler(req, res)
    await started.promise
    if (reason === 'disconnect') res.emit('close')
    else cleanup.forEach(dispose => dispose())
    await finished
    await tick()
    assert.equal(stopped, true)
    assert.equal(calls, 1)
    assert.equal(res.listenerCount('close'), 0)
    assert.equal(req.listenerCount('aborted'), 0)
    await assert.rejects(readFile(path.join(library, '.readkit', 'learning-cache.json')), { code: 'ENOENT' })
  })
}
