import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { importBook } from '../book-import.js'

test('PDF imports bound Python concurrency, skip abandoned work and recover after failure', async () => {
  const config = { root: '.', library: 'library', lifetime: new AbortController().signal }
  const gate = Promise.withResolvers()
  const calls = []
  const run = (file, signal) => importBook(config, file, signal, async (argv, abort) => {
    calls.push(argv[1])
    assert.deepEqual(argv, ['ingest', file, '--out', config.library, '--report-id'])
    assert.equal(abort.aborted, false)
    if (file === 'first.PDF') return gate.promise
    return file
  })
  const cancel = new AbortController()
  const first = run('first.PDF')
  const skipped = run('skip.pdf', cancel.signal)
  const rest = [1, 2, 3].map(i => run(i + '.pdf'))
  await assert.rejects(run('overflow.pdf'), /队列已满/)
  cancel.abort()
  await assert.rejects(skipped, { name: 'AbortError' })
  rest.push(run('4.pdf'))
  assert.equal(await run('other.fb2'), 'other.fb2')
  assert.deepEqual(calls, ['first.PDF', 'other.fb2'])
  gate.reject(new Error('NO_TEXT'))
  await assert.rejects(first, /NO_TEXT/)
  assert.deepEqual(await Promise.all(rest), ['1.pdf', '2.pdf', '3.pdf', '4.pdf'])
  assert.deepEqual(calls.slice(2), ['1.pdf', '2.pdf', '3.pdf', '4.pdf'])
})

test('plugin shutdown cancels the PDF backlog and waits for active adapter cleanup', async () => {
  const lifetime = new AbortController()
  const config = { root: '.', library: '.', lifetime: lifetime.signal }
  const gate = Promise.withResolvers()
  let settled = false, calls = 0
  const run = () => importBook(config, 'scan.pdf', undefined, async (_, signal) => {
    calls++
    await gate.promise
    signal.throwIfAborted()
    return ''
  })
  const first = run().finally(() => { settled = true })
  const next = run()
  await tick()
  lifetime.abort()
  await assert.rejects(next, { name: 'AbortError' })
  await tick()
  assert.equal(settled, false)
  gate.resolve()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(calls, 1)
})
