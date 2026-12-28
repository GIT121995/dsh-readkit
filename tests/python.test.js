import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { callPython } from '../python.js'

test('the Python adapter waits for process exit before reporting cancellation', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'readkit-adapter-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'readkit.py'), [
    'import os, time',
    'from pathlib import Path',
    'Path("pid").write_text(str(os.getpid()))',
    'time.sleep(30)',
  ].join('\n'))
  const controller = new AbortController()
  const config = { root, python: process.env.READKIT_PYTHON ?? 'python' }
  const job = callPython(config, ['ingest'], controller.signal, 15000)
  const result = assert.rejects(job, { name: 'AbortError' })
  let pid
  try {
    for (let i = 0; i < 200 && !pid; i++) {
      await wait(50)
      pid = Number(await readFile(path.join(root, 'pid'), 'utf8').catch(() => ''))
    }
  } finally {
    controller.abort()
    await result
  }
  assert.ok(pid > 0)
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

test('missing interpreter reports the original launch failure', async t => {
  // PATH lookup can fail with EACCES when WSL inherits inaccessible directories.
  const root = await mkdtemp(path.join(tmpdir(), 'readkit-missing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(callPython({ root, python: path.join(root, 'missing') }, ['stat']), /ENOENT/)
})
