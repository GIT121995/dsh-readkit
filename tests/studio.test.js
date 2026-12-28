import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createStudioHandler } from '../studio.js'
import { bookDir, parseMarkdownParts, sha256Hex, detectLanguage } from '../library-index.js'

// Exercise the actual handler and its lazy illustrator. Only the host, model
// and publisher are doubles. Record the complete in-memory input.
const ref = { id: 'test', no: 1 }
async function setup(t, model, publish = () => ({}), init = {}) {
  const library = await mkdtemp(path.join(tmpdir(), 'readkit-studio-'))
  const lifetime = new AbortController()
  t.after(async () => {
    lifetime.abort()
    await rm(library, { recursive: true, force: true, maxRetries: 3 })
  })
  const sourceFile = path.join(library, 'source.md')
  const text = '# Test\n\nFirst.\n\nSecond.\n'
  const sourceHash = sha256Hex(Buffer.from(text))
  await writeFile(sourceFile, text)
  const files = []
  const ctx = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'stub', model: 'fake' }) },
    llm: { async *stream(request) { yield { type: 'text-delta', text: await model(request) } } },
  }
  const handler = createStudioHandler(ctx, { library, root: path.resolve('readkit'), lifetime: lifetime.signal }, {
    bookDir, parseMarkdownParts, sha256Hex, detectLanguage,
    getService: (context, name) => context[name],
    readChapter: async () => ({ ...ref, text, sourceHash, title: 'Test', translation: null }),
    readBody: async req => Buffer.from(JSON.stringify(req.body)),
    sendNodeJson: (res, status, data) => Object.assign(res, { status, data }),
    briefError: error => error.message,
    initPanel: async () => JSON.stringify({
      sourceFile, sourceHash, sourceBlocks: 2, targetVersion: 'v1', edition: '01-v1', ...init,
    }),
    async publish(book, input) {
      files.push({ ...input, text: input.content.toString('utf8') })
      return { ok: true, status: 'ready', titleZh: '测试', blocks: 2, ...await publish() }
    },
  })
  async function request(action, body = ref, status = 200) {
    const res = {}
    await handler({ url: '/readkit/api/studio?action=' + action, method: action.startsWith('job&') ? 'GET' : 'POST', body }, res)
    assert.equal(res.status, status, JSON.stringify(res.data))
    return res.data
  }
  async function finished(id) {
    for (let i = 0; i < 500; i++) {
      const { job } = await request('job&id=' + id)
      if (job.status !== 'running') return job
      await pause(10)
    }
    assert.fail('Studio job stalled')
  }
  return { request, finished, files, sourceHash }
}

test('translation retries malformed model output, shares a job and protects publication', { timeout: 10000 }, async t => {
  let calls = 0
  const committing = Promise.withResolvers()
  const release = Promise.withResolvers()
  const replies = [
    '[{"titleZh":"错误","translations":["甲","乙"]}]',
    '{"titleZh":"测试","translations":[null,{}]}',
    'Here is the answer: {"titleZh":"# 测试","translations":["甲","乙"]}.',
  ]
  const { request, files, finished, sourceHash } = await setup(t, () => replies[calls++], async () => {
    committing.resolve()
    await release.promise
  })
  const { jobId } = await request('translate')
  try {
    await committing.promise
    assert.equal((await request('translate')).jobId, jobId)
    await request('cancel', { jobId }, 409)
  } finally { release.resolve() }
  const job = await finished(jobId)
  assert.equal(calls, 3)
  assert.equal(job.status, 'done')
  assert.deepEqual(job.result, { ...ref, titleZh: '测试', blocks: 2, status: 'ready' })
  assert.equal(files.length, 1)
  assert.equal(files[0].text, '# 测试\n\n甲\n\n乙\n')
  assert.deepEqual(files[0].guard, { sourceHash, targetVersion: 'v1' })
})

test('invalid target version cannot silently bypass the publication check', async t => {
  let calls = 0
  const { request, finished, files } = await setup(t, () => {
    calls++
    return '{"titleZh":"测试","translations":["甲","乙"]}'
  }, undefined, { targetVersion: ['v1'] })
  const job = await finished((await request('translate')).jobId)
  assert.equal(job.status, 'error')
  assert.equal(calls, 0)
  assert.deepEqual(files, [])
})

test('an interrupted studio task aborts the adapter and discards late model output', { timeout: 10000 }, async t => {
  const started = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  const { request, finished, files } = await setup(t, async ({ signal }) => {
    started.resolve()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    stopped.resolve()
    return '{"titleZh":"测试","translations":["甲","乙"]}'
  })
  await request('ask', { ...ref, messages: [{ role: 'user', content: 42 }] }, 400)
  await request('translate', [], 400)
  const { jobId } = await request('translate')
  await started.promise
  await request('cancel', { jobId })
  await stopped.promise
  assert.equal((await finished(jobId)).status, 'cancelled')
  assert.deepEqual(files, [])
})

const plan = JSON.stringify({
  cover: { brief: 'cover' },
  figures: [{ brief: 'last', afterBlock: 2 }, null, { brief: 'first', afterBlock: 1 }],
})
test('illustration recovers from invalid planning and scopes repeated SVG ids per figure', async t => {
  let calls = 0
  const { request, finished, files } = await setup(t, () => {
    calls++
    if (calls === 1) return '{"cover":[]}'
    if (calls === 2) return plan
    return '<svg viewBox="0 0 10 10"><g id="sample"/><use href="#sample"/></svg>'
  })
  const job = await finished((await request('illustrate')).jobId)
  assert.equal(job.status, 'done', job.error)
  assert.deepEqual(job.result, { ...ref, edition: '01-v1', title: 'Test', figures: 3, status: 'ready' })
  assert.equal(calls, 5)
  assert.equal(files.length, 1)
  const { text, draftHash } = files[0]
  for (const prefix of ['rk-cover-', 'rk-s1-', 'rk-s2-']) {
    assert.ok(text.includes('id="' + prefix + 'sample"'))
    assert.ok(text.includes('href="#' + prefix + 'sample"'))
  }
  assert.ok(text.includes('First.') && text.includes('Second.'))
  assert.ok(text.indexOf('First.') < text.indexOf('rk-s1-sample'))
  assert.ok(text.indexOf('rk-s1-sample') < text.indexOf('Second.'))
  assert.equal(draftHash, sha256Hex(Buffer.from('# Test\n\nFirst.\n\nSecond.\n')))
})

test('repeated invalid figure replies never reach the publisher', async t => {
  let count = 0
  const { request, finished, files } = await setup(t, () => ++count === 1
    ? plan : '<svg viewBox="0 0 10 10"><script/></svg>')
  const job = await finished((await request('illustrate')).jobId)
  assert.equal(job.status, 'error')
  assert.match(job.error, /SVG/)
  assert.deepEqual(files, [])
})
