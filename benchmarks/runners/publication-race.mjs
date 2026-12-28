// Run from the repository root. Both contenders wait for the other's
// decision before releasing the lock. No timing guesses or personal data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { editionWrite } from '../../publication.js'

const child = String.raw`
from pathlib import Path
import sys
from types import SimpleNamespace
from readkit import readkit

book = Path(sys.argv[1])
def hold(args):
    with (book / ('receipt-' + key)).open('xb') as receipt:
        receipt.write(b'python')
    print('held', flush=True)
    if input() != 'release':
        raise RuntimeError('bad handshake')

print('ready', flush=True)
for line in sys.stdin:
    key = str(int(line))
    try:
        readkit.edition_command(SimpleNamespace(book=book, func=hold))
    except SystemExit as exc:
        if '其他进程' not in str(exc):
            raise
        print('busy', flush=True)
    except OSError as exc:
        # Competing directory renames have different platform error codes.
        import errno
        if exc.errno not in (errno.EEXIST, errno.EACCES, errno.ENOTEMPTY, errno.EPERM):
            raise
        print('busy', flush=True)
    else:
        print('released', flush=True)
`

const book = await mkdtemp(path.join(tmpdir(), 'readkit-lock-'))
const py = spawn(process.env.READKIT_PYTHON || 'python', ['-B', '-u', '-c', child, book], {
  windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, PYTHONUTF8: '1' },
})
const closed = once(py, 'close')
const lines = createInterface({ input: py.stdout })[Symbol.asyncIterator]()
const send = line => py.stdin.write(line + '\n')
const response = async () => (await lines.next()).value
const deadline = setTimeout(() => py.kill(), 60000)
const wins = { node: 0, python: 0 }
try {
  assert.equal(await response(), 'ready')
  for (let i = 0; i < 48; i++) {
    const receipt = path.join(book, 'receipt-' + i)
    let entered = false
    const attempt = () => editionWrite(book, async () => {
      entered = true
      await writeFile(receipt, 'node', { flag: 'wx' })
      assert.equal(await response(), 'busy')
    })
    const node = i % 2 ? attempt() : null
    send(i)
    try {
      await (node ?? attempt())
      wins.node++
    } catch (err) {
      if (entered || (!/其他进程/.test(err.message) &&
          !['EEXIST', 'ENOTEMPTY', 'EACCES', 'EPERM'].includes(err.code))) throw err
      assert.equal(await response(), 'held')
      send('release')
      assert.equal(await response(), 'released')
      wins.python++
    }
    assert.equal(await readFile(receipt, 'utf8'), entered ? 'node' : 'python')
    assert.equal((await readdir(book)).length, i + 1)
  }
  py.stdin.end()
  assert.equal((await closed)[0], 0)
  console.log(process.platform, wins, 'verified receipts', wins.node + wins.python)
} finally {
  clearTimeout(deadline)
  py.kill()
  await closed
  await rm(book, { recursive: true, force: true, maxRetries: 3 })
}
