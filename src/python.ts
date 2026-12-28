// Generated from src/python.ts by npm run build
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

type Config = { root: string, python: string }
const run = promisify(execFile)

export async function callPython(config: Config, argv: string[], signal?: AbortSignal, timeout = 240_000) {
  signal?.throwIfAborted()
  const script = path.join(config.root, 'readkit.py')
  const job = run(config.python, [script, ...argv], {
    cwd: config.root, timeout, signal, windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  })
  // Abort can reject execFile before exit. Keep the upload and its queue slot
  // until the process and its stdio handles have actually closed.
  const closed = new Promise<void>(resolve => job.child.once('close', () => resolve()))
  try {
    const { stdout } = await job
    return stdout.trim()
  } catch (error) {
    await closed
    signal?.throwIfAborted()
    if (!(error instanceof Error)) throw error
    const stdout = 'stdout' in error ? error.stdout : ''
    const stderr = 'stderr' in error ? error.stderr : ''
    throw new Error((String(stdout ?? '') + String(stderr ?? '')).trim() || error.message)
  }
}
