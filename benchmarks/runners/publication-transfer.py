"""Create synthetic interrupted publications on one OS; verify copies on another."""
import json
from types import SimpleNamespace
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from readkit import readkit as engine

CHILD = """
import os, sys, json
from pathlib import Path
from readkit import readkit as engine
folder, stop, files, locked = sys.argv[1:]
replace = os.replace
def crash(src, dest):
    replace(src, dest)
    if Path(dest).name == stop:
        os._exit(71)
os.replace = crash
def publish(_):
    engine.publish_files({Path(folder)/name: bytes.fromhex(data) for name, data in json.loads(files).items()})
if locked:
    from types import SimpleNamespace
    engine.edition_command(SimpleNamespace(book=folder, func=publish))
else:
    publish(None)
"""
NATIVE = """
import fs from 'node:fs/promises'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
const [folder, stop, files] = process.argv.slice(1)
const rename = fs.rename
fs.rename = async (a, b) => {
  await rename(a, b)
  if (path.basename(b) === stop) process.exit(71)
}
syncBuiltinESMExports()
const { editionWrite, publishFiles } = await import('./publication.js')
const bodies = Object.entries(JSON.parse(files)).map(([name, hex]) => [name, Buffer.from(hex, 'hex')])
const [manifest, data] = bodies.pop()
const previous = await fs.readFile(path.join(folder, manifest))
await editionWrite(folder, () => publishFiles(folder, manifest, previous, JSON.parse(data), new Map(bodies), async () => {}))
"""
RECOVER = """
import { editionWrite, recoverPublication } from './publication.js'
const [folder, manifest] = process.argv.slice(1)
for (let i = 0; i < 2; i++) await editionWrite(folder, () => recoverPublication(folder, manifest))
"""
READER = """
import { publishedBytes } from './publication.js'
process.stdout.write(await publishedBytes(process.argv[1]))
"""


def cases(locked):
    for kind, names in [('zh', ['01_山谷.md', '_glossary.md', '00_translation.json']),
                        ('art', ['index.html', 'meta.json'])]:
        def content(version):
            manifest = json.dumps({'version': version}, indent=2) + '\n' if locked else json.dumps({'version': version})
            return {name: (manifest if name.endswith('.json')
                           else f'{version} 山谷 {name}\r\n').encode() for name in names}
        for n, stop in enumerate(names):
            yield f'{kind}-{n}', stop, content(1), content(2)


def create(output, writer):
    output.mkdir()
    for key, stop, before, after in cases(writer):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for name, data in before.items():
                (folder / name).write_bytes(data)
            files = json.dumps({k: v.hex() for k, v in after.items()})
            args = [folder, stop, files]
            command = (['node', '--input-type=module', '-e', NATIVE, *args] if writer == 'node'
                       else [sys.executable, '-B', '-c', CHILD, *args, writer])
            child = subprocess.run(command, cwd=ROOT, timeout=30)
            if child.returncode != 71:
                raise RuntimeError(f'Crash fixture failed: {key}')
            if writer and len(list((folder / '.edition-write-v1').iterdir())) != 1:
                raise ValueError(f'Missing lock owner in {key}')
            shutil.copytree(folder, output / key)


def verify(source, reader):
    # Also exercise both current engines against pre-lock fixtures.
    for mode in [reader] if reader else ['python', 'node']:
        verify_copy(source, mode, locked=bool(reader))


def verify_copy(source, reader, locked):
    for key, stop, before, after in cases(locked):
        expected = after if stop.endswith('.json') else before
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / key
            shutil.copytree(source / key, folder)
            for name, data in expected.items():
                file = folder / name
                raw = file.read_bytes() if name.endswith('.json') else subprocess.check_output(
                    ['node', '--input-type=module', '-e', READER, file], cwd=ROOT, timeout=20)
                if raw != data:
                    raise ValueError(f'Offline mismatch in {key} / {name}')
            if not (folder / '.publish-v1').is_dir():
                raise ValueError('Offline read removed the journal')
            if locked and len(list((folder / '.edition-write-v1').iterdir())) != 1:
                raise ValueError(f'Missing lock owner in {key}')
            if reader == 'node':
                subprocess.run(['node', '--input-type=module', '-e', RECOVER, folder, next(reversed(expected))],
                               cwd=ROOT, timeout=20, check=True)
            else:
                for _ in range(2):
                    engine.edition_command(SimpleNamespace(book=folder, func=lambda _: engine.recover_publication(folder)))
            if {p.name: p.read_bytes() for p in folder.iterdir()} != expected:
                raise ValueError(f'Recovery mismatch in {key}')
            print(sys.platform, reader, key, 'ok')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['create', 'verify'])
    parser.add_argument('path', type=Path)
    parser.add_argument('--engine', choices=['node', 'python'], default='',
                        help='include the book lock and use this writer or recovery engine')
    args = parser.parse_args()
    {'create': create, 'verify': verify}[args.action](args.path.resolve(), args.engine)
